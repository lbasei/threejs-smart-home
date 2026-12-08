/**
 * DWG 户型图解析模块（前端 WASM 方案）
 * 使用 @mlightcad/libredwg-web 解析 DWG，输出与 dxfParser 一致的 floorPlan 结构
 * 通过 CDN 动态加载，避免 webpack 打包 libredwg-web 时的兼容性问题
 */
import { computeBounds } from '@/utils/dxfParser';
import { inferWindowsFromGaps, filterFrameWalls, INFER_GAP_WINDOWS, isWindowWall, tagLayerWindows } from '@/utils/floorPlanUtils';

/** 缓存的 LibreDwg 实例 */
let libredwgInstance = null;

// 同源自托管路径，避免 CDN 跨域导致 "Failed to fetch dynamically imported module"
const LIBREDWG_PATH = '/libredwg/libredwg-web.js';
const WASM_BASE = '/libredwg-wasm'; // 项目 public 下的 wasm 路径

/**
 * 获取或初始化 LibreDwg 实例（从同源懒加载）
 * @returns {Promise<{Dwg_File_Type: number, LibreDwg: object}>}
 */
async function getLibreDwg() {
  if (libredwgInstance) return libredwgInstance;
  const mod = await import(/* webpackIgnore: true */ LIBREDWG_PATH);
  const libredwg = await mod.LibreDwg.create(WASM_BASE);
  libredwgInstance = { Dwg_File_Type: mod.Dwg_File_Type, LibreDwg: libredwg };
  return libredwgInstance;
}

/**
 * LibreDWG 错误码（见 https://www.gnu.org/software/libredwg/manual/html_node/Errors.html）
 * 64 = DWG_ERR_VALUEOUTOFBOUNDS（数值越界，非关键错误，解析会继续）
 * 128 = DWG_ERR_CRITICAL 及以上为关键错误，会终止解析
 */
const DWG_ERR_VALUEOUTOFBOUNDS = 64;
const DWG_ERR_CRITICAL = 128;

/**
 * 使用底层 API 读取 DWG，获取 error 与 data，以正确处理 error 64
 */
function dwgReadWithErrorInfo(libredwg, buffer) {
  const wasm = libredwg.wasmInstance;
  const fileName = 'tmp.dwg';
  wasm.FS.writeFile(fileName, new Uint8Array(buffer));
  const result = wasm.dwg_read_file(fileName);
  wasm.FS.unlink(fileName);
  return result;
}

/**
 * 解析 DWG 文件为户型图数据
 * @param {File} file - DWG 文件（二进制）
 * @returns {Promise<Object>} 户型图数据 { walls, bounds, scale, layers }
 */
export async function parseDwgFile(file) {
  const buffer = await file.arrayBuffer();
  const { LibreDwg: libredwg } = await getLibreDwg();

  const result = dwgReadWithErrorInfo(libredwg, buffer);
  const { error, data: dwgData } = result;

  if (error >= DWG_ERR_CRITICAL) {
    throw new Error(
      `DWG 解析失败（错误码 ${error}：关键错误）。该文件格式可能不受支持，建议在 AutoCAD 中另存为 DXF 格式后重新上传。`
    );
  }

  if (!dwgData) {
    const hint = error === DWG_ERR_VALUEOUTOFBOUNDS
      ? '错误码 64（数值越界）通常由较新版本 DWG 或特殊对象引起，建议在 AutoCAD 中另存为 DXF 格式后重新上传。'
      : `错误码 ${error}。`;
    throw new Error(`DWG 解析失败，无法读取文件数据。${hint}`);
  }

  try {
    const db = libredwg.convert(dwgData);
    libredwg.dwg_free(dwgData);
    const floorPlan = normalizeDwgToFloorPlan(db);
    return floorPlan;
  } catch (err) {
    libredwg.dwg_free(dwgData);
    throw err;
  }
}

/**
 * 从顶点数组中提取 {x, y}，兼容不同实体类型的顶点结构
 */
function toXY(v) {
  if (v.point) {
    return { x: num(v.point.x), y: num(v.point.y) };
  }
  return { x: num(v.x), y: num(v.y) };
}

function num(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function getPoint(p) {
  if (!p || typeof p !== 'object') return null;
  const x = num(p.x ?? p._x ?? p[0]);
  const y = num(p.y ?? p._y ?? p[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * 将单个实体转为 wall 对象（如有），否则返回 null
 */
function entityToWall(ent, walls, prefix) {
  const layer = typeof ent.layer === 'string' ? ent.layer : (ent.layer && ent.layer.name) || '0';
  const type = (ent.type || '').toUpperCase();

  if (type === 'LINE') {
    const p1 = getPoint(ent.startPoint || ent.start);
    const p2 = getPoint(ent.endPoint || ent.end);
    if (p1 && p2) {
      return {
        id: `${prefix}_${walls.length}`,
        vertices: [p1, p2],
        closed: false,
        layer
      };
    }
  }
  if ((type === 'LWPOLYLINE' || type === 'POLYLINE') && ent.vertices && ent.vertices.length >= 2) {
    const vertices = ent.vertices.map(toXY);
    const closed = !!(ent.flag & 1);
    return { id: `${prefix}_${walls.length}`, vertices, closed, layer };
  }
  if (type === 'POLYLINE2D' && ent.vertices && ent.vertices.length >= 2) {
    const vertices = ent.vertices.map(toXY);
    const closed = !!(ent.flag & 1);
    return { id: `${prefix}_${walls.length}`, vertices, closed, layer };
  }
  if (type === 'POLYLINE3D' && ent.vertices && ent.vertices.length >= 2) {
    const vertices = ent.vertices.map(toXY);
    const closed = !!(ent.flag & 1);
    return { id: `${prefix}_${walls.length}`, vertices, closed, layer };
  }
  if (type === 'MLINE' && ent.vertices && ent.vertices.length >= 1) {
    const vertices = ent.vertices.map((v) => toXY(v.vertex || v));
    if (vertices.length >= 2) {
      return { id: `mline_${walls.length}`, vertices, closed: false, layer };
    }
  }
  if (type === 'ARC' && ent.center) {
    const cx = num(ent.center.x);
    const cy = num(ent.center.y);
    const r = num(ent.radius);
    if (Number.isFinite(cx) && Number.isFinite(cy) && r > 0) {
      const verts = arcToVertices(cx, cy, r, ent.startAngle, ent.endAngle);
      if (verts.length >= 2) return { id: `arc_${walls.length}`, vertices: verts, closed: false, layer };
    }
  }
  if (type === 'CIRCLE' && ent.center) {
    const cx = num(ent.center.x);
    const cy = num(ent.center.y);
    const r = num(ent.radius);
    if (Number.isFinite(cx) && Number.isFinite(cy) && r > 0) {
      const verts = arcToVertices(cx, cy, r, 0, Math.PI * 2);
      if (verts.length >= 3) return { id: `circle_${walls.length}`, vertices: verts, closed: true, layer };
    }
  }
  return null;
}

function arcToVertices(cx, cy, r, startAngle, endAngle) {
  let start = startAngle;
  let end = endAngle;
  if (Math.abs(end - start) > Math.PI * 2.5) {
    start = (start * Math.PI) / 180;
    end = (end * Math.PI) / 180;
  }
  const verts = [];
  const span = end - start;
  const n = Math.max(8, Math.ceil(Math.abs(span) / (Math.PI / 12)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + t * span;
    verts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return verts;
}

function isValidWall(wall) {
  if (!wall || !wall.vertices || wall.vertices.length < 2) return false;
  for (const v of wall.vertices) {
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return false;
  }
  return true;
}

/** 坐标变换：块局部坐标 → 世界坐标（含插入点、缩放、旋转） */
function transformPoint(p, insPt, xScale, yScale, rotation) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  const sx = num(p.x) * (xScale ?? 1);
  const sy = num(p.y) * (yScale ?? 1);
  const r = num(rotation) || 0;
  return {
    x: num(insPt?.x) + sx * Math.cos(r) - sy * Math.sin(r),
    y: num(insPt?.y) + sx * Math.sin(r) + sy * Math.cos(r)
  };
}

/** 将墙体顶点按 INSERT 变换到世界坐标 */
function transformWallVertices(vertices, insPt, xScale, yScale, rotation) {
  return vertices.map((v) => transformPoint(v, insPt, xScale, yScale, rotation)).filter(Boolean);
}

/**
 * 展开 INSERT 块引用，将其中的 LINE/LWPOLYLINE 等转为墙体并加入列表
 * 支持嵌套 INSERT：块内的 INSERT（如 _Frame 内的 WINDOW）会递归展开
 */
function expandInsertToWalls(insertEnt, blockMap, walls, layerMap, prefix = 'insert', parentTransform = null) {
  const type = (insertEnt.type || '').toUpperCase();
  if (type !== 'INSERT') return;
  const name = insertEnt.name || insertEnt.block_name;
  if (!name || name.startsWith('*')) return; // 跳过 *Model_Space、*Paper_Space 等
  const block = blockMap.get(name);
  if (!block || !block.entities || !block.entities.length) return;

  const insPt = insertEnt.insertionPoint || insertEnt.ins_pt;
  const xScale = num(insertEnt.xScale) || 1;
  const yScale = num(insertEnt.yScale) || 1;
  const rotation = num(insertEnt.rotation) || 0;

  // 若有父级变换，先变换插入点到世界坐标
  const basePt = parentTransform
    ? parentTransform.point(insPt)
    : insPt;
  const baseScaleX = parentTransform ? parentTransform.sx * xScale : xScale;
  const baseScaleY = parentTransform ? parentTransform.sy * yScale : yScale;
  const baseRotation = (parentTransform ? parentTransform.rotation : 0) + rotation;

  const insKey = `${name}_${num(basePt?.x).toFixed(2)}_${num(basePt?.y).toFixed(2)}`;
  const tx = {
    point: (p) => transformPoint(p, basePt, baseScaleX, baseScaleY, baseRotation),
    sx: baseScaleX,
    sy: baseScaleY,
    rotation: baseRotation
  };

  block.entities.forEach((ent) => {
    const entType = (ent.type || '').toUpperCase();
    if (entType === 'INSERT' && blockMap) {
      expandInsertToWalls(ent, blockMap, walls, layerMap, prefix, tx);
      return;
    }
    const wall = entityToWall(ent, walls, prefix);
    if (!wall || !isValidWall(wall)) return;
    const transformed = transformWallVertices(wall.vertices, basePt, baseScaleX, baseScaleY, baseRotation);
    if (transformed.length < 2) return;
    walls.push({
      ...wall,
      id: `${prefix}_${walls.length}`,
      vertices: transformed,
      sourceBlock: name,
      insertInstanceId: insKey
    });
    layerMap[wall.layer] = true;
  });
}

/**
 * 窗户块由 3 条平行线表示，所有线标 skipExtrude，挤出时仅创建透明窗户墙，避免重叠突出
 */
function markWindowMiddleLines(walls) {
  const byInsert = new Map();
  walls.forEach((w) => {
    if (!isWindowWall(w) || !w.insertInstanceId) return;
    const list = byInsert.get(w.insertInstanceId) || [];
    list.push(w);
    byInsert.set(w.insertInstanceId, list);
  });

  byInsert.forEach((list) => {
    if (list.length < 2) return;
    const items = list.map((wall) => {
      const [p1, p2] = wall.vertices;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const isHorizontal = Math.abs(dy) < Math.abs(dx);
      const pos = isHorizontal ? (p1.y + p2.y) / 2 : (p1.x + p2.x) / 2;
      return { wall, pos };
    });
    items.sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < items.length; i++) {
      items[i].wall.skipExtrude = true;
    }
  });
}

/**
 * 从实体列表收集墙体（含 INSERT 块展开）
 * @param {string} currentBlockName - 当前块名（从块内收集时传入），用于标记来源以便过滤外框
 */
function collectWallsFromEntities(entities, walls, layerMap, blockMap = null, prefix = 'wall', currentBlockName = null) {
  entities.forEach((ent) => {
    const type = (ent.type || '').toUpperCase();
    if (type === 'INSERT' && blockMap) {
      expandInsertToWalls(ent, blockMap, walls, layerMap, prefix);
      return;
    }
    const wall = entityToWall(ent, walls, prefix);
    if (wall && isValidWall(wall)) {
      const tagged = { ...wall };
      if (currentBlockName) tagged.sourceBlock = currentBlockName;
      walls.push(tagged);
      layerMap[wall.layer] = true;
    }
  });
}

/**
 * 将 libredwg DwgDatabase 实体转换为统一的户型图结构
 * 同时从 db.entities（模型/图纸空间）和 BLOCK_RECORD（块定义）中提取，因户型图可能绘制在块内
 * @param {Object} db - libredwg convert() 返回的 DwgDatabase
 * @returns {Object} { walls, bounds, scale, layers }
 */
function normalizeDwgToFloorPlan(db) {
  const walls = [];
  const layerMap = {};
  const debug =
    typeof window !== 'undefined' &&
    window.location &&
    window.location.search &&
    window.location.search.includes('debug=dwg');

  const blockRecords = db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries;
  const blockMap = new Map();
  if (blockRecords) {
    blockRecords.forEach((btr) => {
      if (btr.name && btr.entities) blockMap.set(btr.name, btr);
    });
  }

  collectWallsFromEntities(db.entities || [], walls, layerMap, blockMap, 'ent');
  tagLayerWindows(walls);
  if (INFER_GAP_WINDOWS) inferWindowsFromGaps(walls);
  markWindowMiddleLines(walls);

  // 当 db.entities 未收集到墙体时，从块中收集（如 _Frame 等）；必须传入 blockMap 以展开 INSERT
  if (blockRecords && walls.length === 0) {
    if (debug) {
      const entityTypes = (db.entities || []).map((e) => e.type);
      console.log('[DWG] db.entities:', db.entities?.length, 'types:', [...new Set(entityTypes)]);
      blockRecords.forEach((btr) => {
        const types = (btr.entities || []).map((e) => e.type);
        console.log('[DWG] block', btr.name, 'entities:', btr.entities?.length, 'types:', [...new Set(types)]);
      });
    }
    // 仅从可能包含户型的块收集：*Model_Space、*Paper_Space、或名称含 Frame 的布局块
    const layoutBlockNames = ['*Model_Space', '*Paper_Space', '*Paper_Space0'];
    const frameBlocks = blockRecords.filter((btr) => btr.name && (
      layoutBlockNames.includes(btr.name) || /_?Frame|Layout/i.test(btr.name)
    ));
    (frameBlocks.length ? frameBlocks : blockRecords).forEach((btr) => {
      if (!btr.name || btr.name.startsWith('*D')) return; // 跳过尺寸块 *D17 等
      const blockEntities = btr.entities || [];
      collectWallsFromEntities(blockEntities, walls, layerMap, blockMap, 'block', btr.name);
    });
  }

  const filtered = filterFrameWalls(walls);
  walls.length = 0;
  walls.push(...filtered);

  if (debug) {
    const firstLine = (db.entities || []).find((e) => (e.type || '').toUpperCase() === 'LINE');
    console.log('[DWG] walls collected:', walls.length, walls[0] ? ['sample:', walls[0]] : '');
    if (firstLine && walls.length === 0)
      console.log('[DWG] first LINE:', { startPoint: firstLine.startPoint, endPoint: firstLine.endPoint });

    // 打印各个块名及示例墙体数据，便于识别门口/方向指示块
    const blockDebugMap = new Map();
    walls.forEach((w) => {
      const key = w.sourceBlock || '(NO_BLOCK)';
      if (!blockDebugMap.has(key)) blockDebugMap.set(key, []);
      const list = blockDebugMap.get(key);
      if (list.length < 5) {
        list.push({
          id: w.id,
          layer: w.layer,
          closed: w.closed,
          skipExtrude: w.skipExtrude,
          vertices: w.vertices
        });
      }
    });
    console.log('[DWG] 识别到的块及示例墙体数据:');
    blockDebugMap.forEach((list, name) => {
      console.log('  block:', name, 'example walls:', list);
    });
  }

  const bounds = computeBounds(walls);
  const maxDim = Math.max(
    bounds.maxX - bounds.minX,
    bounds.maxY - bounds.minY,
    1
  );
  const scale = 1 / maxDim;

  // 控制台输出 DWG 解析结果
  if (typeof console !== 'undefined' && console.log) {
    const byLayer = new Map();
    const byBlock = new Map();
    walls.forEach((w) => {
      const layer = w.layer || '(无)';
      byLayer.set(layer, (byLayer.get(layer) || 0) + 1);
      const block = w.sourceBlock || '(NO_BLOCK)';
      byBlock.set(block, (byBlock.get(block) || 0) + 1);
    });
    console.log('[DWG 解析结果]', {
      墙体总数: walls.length,
      图层: Object.fromEntries(byLayer),
      块分布: Object.fromEntries(byBlock),
      包围盒: bounds,
      缩放: scale
    });
    if (walls.length > 0) {
      console.log('[DWG 示例墙体]', walls.slice(0, 3).map((w) => ({
        id: w.id,
        layer: w.layer,
        block: w.sourceBlock,
        closed: w.closed,
        vertices: w.vertices?.length,
        skipExtrude: w.skipExtrude
      })));
    }
  }

  return {
    walls,
    bounds,
    scale,
    layers: Object.keys(layerMap)
  };
}
