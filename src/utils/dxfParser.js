/**
 * DXF 户型图解析模块
 * 将 DXF 文件解析为统一的户型图数据结构，供 2D 渲染和 3D 挤出使用
 */
import DxfParser from 'dxf-parser';
import { inferWindowsFromGaps, filterFrameWalls, INFER_GAP_WINDOWS, isWindowWall, tagLayerWindows } from '@/utils/floorPlanUtils';

/**
 * 解析 DXF 文件为户型图数据
 * @param {File} file - DXF 文件
 * @returns {Promise<Object>} 户型图数据 { walls, bounds, scale }
 */
export function parseDxfFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parser = new DxfParser();
        const dxf = parser.parseSync(e.target.result);
        const floorPlan = normalizeToFloorPlan(dxf);
        resolve(floorPlan);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsText(file, 'utf-8');
  });
}

/**
 * 解析 DXF 字符串（用于测试或服务端数据）
 * @param {string} dxfString - DXF 内容
 * @returns {Object} 户型图数据
 */
export function parseDxfString(dxfString) {
  const parser = new DxfParser();
  const dxf = parser.parseSync(dxfString);
  return normalizeToFloorPlan(dxf);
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

function isValidWall(wall) {
  if (!wall || !wall.vertices || wall.vertices.length < 2) return false;
  for (const v of wall.vertices) {
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return false;
  }
  return true;
}

/** DXF 坐标变换：块局部 → 世界坐标 */
function transformPoint(p, insPt, xScale, yScale, rotation) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  const sx = num(p.x) * (xScale ?? 1);
  const sy = num(p.y) * (yScale ?? 1);
  const r = (num(rotation) || 0) * (Math.PI / 180);
  return {
    x: num(insPt?.x) + sx * Math.cos(r) - sy * Math.sin(r),
    y: num(insPt?.y) + sx * Math.sin(r) + sy * Math.cos(r)
  };
}

function transformWallVertices(vertices, insPt, xScale, yScale, rotation) {
  return vertices.map((v) => transformPoint(v, insPt, xScale, yScale, rotation)).filter(Boolean);
}

/** 从 DXF 实体转为 wall 对象 */
function entityToWall(ent, walls, prefix) {
  const layer = ent.layer || '0';
  const type = (ent.type || '').toUpperCase();

  if (type === 'LINE') {
    const p1 = (ent.vertices && ent.vertices.length >= 2)
      ? getPoint(ent.vertices[0])
      : getPoint(ent.startPoint || ent.start);
    const p2 = (ent.vertices && ent.vertices.length >= 2)
      ? getPoint(ent.vertices[1])
      : getPoint(ent.endPoint || ent.end);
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
    const vertices = ent.vertices.map((v) => getPoint(v)).filter(Boolean);
    if (vertices.length >= 2) {
      return {
        id: `${prefix}_${walls.length}`,
        vertices,
        closed: ent.shape === true,
        layer
      };
    }
  }
  return null;
}

/**
 * 展开 INSERT 块引用，将块内 LINE/LWPOLYLINE 转为墙体
 * 支持嵌套 INSERT，与 DWG 解析器逻辑一致，便于识别 WINDOW 等窗户块
 */
function expandInsertToWalls(insertEnt, blockMap, walls, layerMap, prefix = 'insert', parentTransform = null) {
  const type = (insertEnt.type || '').toUpperCase();
  if (type !== 'INSERT') return;
  const name = insertEnt.name;
  if (!name || String(name).startsWith('*')) return;
  const block = blockMap.get(name);
  if (!block || !block.entities || !block.entities.length) return;

  const insPt = insertEnt.position || insertEnt.insertionPoint;
  const xScale = num(insertEnt.xScale) || 1;
  const yScale = num(insertEnt.yScale) || 1;
  const rotation = num(insertEnt.rotation) || 0;

  const basePt = parentTransform
    ? parentTransform.point(insPt)
    : insPt;
  const baseScaleX = parentTransform ? parentTransform.sx * xScale : xScale;
  const baseScaleY = parentTransform ? parentTransform.sy * yScale : yScale;
  const baseRotation = (parentTransform ? parentTransform.rotation : 0) + rotation * (Math.PI / 180);

  const insKey = `${name}_${num(basePt?.x).toFixed(2)}_${num(basePt?.y).toFixed(2)}`;
  const tx = {
    point: (p) => {
      const r = baseRotation * (180 / Math.PI);
      return transformPoint(p, basePt, baseScaleX, baseScaleY, r);
    },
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
    const rDeg = baseRotation * (180 / Math.PI);
    const transformed = transformWallVertices(wall.vertices, basePt, baseScaleX, baseScaleY, rDeg);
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
 * 窗户块由多条平行线表示，所有线标 skipExtrude，挤出时仅创建透明窗户墙，避免重叠突出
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

/** 从实体列表收集墙体（含 INSERT 块展开） */
function collectWallsFromEntities(entities, walls, layerMap, blockMap, prefix = 'ent') {
  entities.forEach((ent) => {
    const type = (ent.type || '').toUpperCase();
    if (type === 'INSERT' && blockMap) {
      expandInsertToWalls(ent, blockMap, walls, layerMap, prefix);
      return;
    }
    const wall = entityToWall(ent, walls, prefix);
    if (wall && isValidWall(wall)) {
      walls.push(wall);
      layerMap[wall.layer] = true;
    }
  });
}

/**
 * 将 DXF 实体转换为统一的户型图结构
 * @param {Object} dxf - dxf-parser 解析结果
 * @returns {Object} { walls: Array, bounds: Object, scale: number }
 */
function normalizeToFloorPlan(dxf) {
  const walls = [];
  const layerMap = {};
  const entities = dxf.entities || [];
  const blocks = dxf.blocks || {};

  const blockMap = new Map();
  Object.keys(blocks).forEach((name) => {
    if (blocks[name] && blocks[name].entities) {
      blockMap.set(name, blocks[name]);
    }
  });

  collectWallsFromEntities(entities, walls, layerMap, blockMap, 'ent');
  tagLayerWindows(walls);
  if (INFER_GAP_WINDOWS) inferWindowsFromGaps(walls);
  markWindowMiddleLines(walls);

  const filtered = filterFrameWalls(walls);
  walls.length = 0;
  walls.push(...filtered);

  // 调试输出：打印识别到的块名和对应的若干 wall 数据，方便在控制台查看
  if (typeof window !== 'undefined') {
    const blockDebugMap = new Map();
    filtered.forEach((w) => {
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
    // 在控制台打印所有块名及示例数据
    console.log('[DXF] 识别到的块及示例墙体数据:');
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

  return {
    walls,
    bounds,
    scale,
    layers: Object.keys(layerMap)
  };
}

/**
 * 计算所有墙体的包围盒
 * @param {Array} walls - 墙体数组
 * @returns {Object} { minX, minY, maxX, maxY, width, height }
 */
export function computeBounds(walls) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  walls.forEach((wall) => {
    wall.vertices.forEach((v) => {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
    });
  });

  if (minX === Infinity) {
    minX = 0;
    minY = 0;
    maxX = 10;
    maxY = 10;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY
  };
}
