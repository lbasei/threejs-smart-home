/**
 * 户型图后处理工具
 * 缺口式窗户推断、外框过滤等
 */

/** 是否视为窗户（块名或图层名） */
export function isWindowWall(wall) {
  if (!wall) return false;
  const block = wall.sourceBlock ? String(wall.sourceBlock).toUpperCase() : '';
  const layer = wall.layer ? String(wall.layer).toUpperCase() : '';
  if (/WINDOW|窗|窗户|WIN|C_|门窗|MC|玻璃|GLASS|^W[-_]?/i.test(block)) return true;
  if (/窗|窗户|WINDOW|WIN|WINDOWS|门窗|玻璃|GLASS/i.test(layer)) return true;
  return false;
}

/** 是否视为门（块名或图层名；排除“门窗”混合关键词） */
export function isDoorWall(wall) {
  if (!wall) return false;
  const block = wall.sourceBlock ? String(wall.sourceBlock).toUpperCase() : '';
  const layer = wall.layer ? String(wall.layer).toUpperCase() : '';
  const hasDoor = /DOOR|ENTRY|GATE|入户|大门|房门|门/i.test(block) || /DOOR|ENTRY|GATE|入户|大门|房门|门/i.test(layer);
  const hasWindow = /WINDOW|WIN|门窗|GLASS|窗|窗户/i.test(block) || /WINDOW|WIN|门窗|GLASS|窗|窗户/i.test(layer);
  return hasDoor && !hasWindow;
}

/** 是否应过滤的外框/图块（图框、布局、标注符号等） */
export function isFrameBlock(name) {
  if (!name) return false;
  const n = String(name);
  // 同时把 MARKER 开头的块（方向指示等）也视为“框架/标注”，在后续过滤掉
  return /_?Frame|Layout|^\*Paper|_ArchTick|_Dot|_DotSmall|^\*D\d|DETAIL|A$|详图|Viewport|^MARKER_/i.test(n);
}

/** 是否应过滤的外框图层 */
export function isFrameLayer(layer) {
  if (!layer) return false;
  const n = String(layer).toUpperCase();
  // 增加 BS-户型构件、0 图层等非主体构件/标注图层的过滤
  return /^(0)$|TITLE|BORDER|FRAME|DEFPOINTS|VPORT|图框|边框|标题栏|图幅|标注|DIM|AXIS|TEXT|BS-户型构件/i.test(n);
}

/** 是否梁图层（DWG 解析时过滤） */
export function isBeamLayer(layer) {
  if (!layer) return false;
  const n = String(layer);
  return /DS-梁|梁|BEAM/i.test(n);
}

/** 是否承重墙柱图层（DWG 解析时过滤） */
export function isColumnLayer(layer) {
  if (!layer) return false;
  const n = String(layer);
  return /承重墙柱|墙柱|DS-柱|BS-柱|柱|COLUMN/i.test(n);
}

/** 过滤外框线条、梁、承重墙柱，保留户型墙体与窗户（窗户一律保留，即使图层含标注等） */
export function filterFrameWalls(walls) {
  const result = walls.filter((w) => {
    if (isWindowWall(w)) return true;
    if (isFrameBlock(w.sourceBlock)) return false;
    if (isFrameLayer(w.layer)) return false;
    if (isBeamLayer(w.layer)) return false;
    if (isColumnLayer(w.layer)) return false;
    return true;
  });
  return result.length > 0 ? result : [...walls];
}

/**
 * 根据图层名标注窗户墙体（窗、窗户、WINDOW、WIN 等）
 * 并将共线的窗户线段分组，便于挤出时创建窗户墙
 */
export function tagLayerWindows(walls) {
  const WINDOW_LAYER = /^.*(窗|窗户|WINDOW|WIN|WINDOWS|门窗|玻璃|GLASS).*$/i;
  walls.forEach((w) => {
    if (w.sourceBlock) return;
    if (w.layer && WINDOW_LAYER.test(String(w.layer))) {
      w.sourceBlock = 'LAYER_WINDOW';
    }
  });
  const layerWalls = walls.filter((w) => w.sourceBlock === 'LAYER_WINDOW');
  if (layerWalls.length < 2) return;
  const dim = (() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    walls.forEach((w) => (w.vertices || []).forEach((v) => {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }));
    return Math.max(maxX - minX, maxY - minY, 1);
  })();
  const eps = dim * 0.002;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const parent = layerWalls.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  const union = (a, b) => { parent[find(a)] = find(b); };
  for (let i = 0; i < layerWalls.length; i++) {
    for (let j = i + 1; j < layerWalls.length; j++) {
      const va = layerWalls[i].vertices;
      const vb = layerWalls[j].vertices;
      if (!va || !vb || va.length < 2 || vb.length < 2) continue;
      if (!areCollinear(va[0], va[1], vb[0], vb[1])) continue;
      const close = dist(va[0], vb[0]) < eps || dist(va[0], vb[1]) < eps ||
        dist(va[1], vb[0]) < eps || dist(va[1], vb[1]) < eps;
      if (close) union(i, j);
    }
  }
  const groups = new Map();
  layerWalls.forEach((w, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(w);
  });
  groups.forEach((list) => {
    if (list.length < 2) return;
    const id = `LAYER_WINDOW_${list[0].vertices[0].x.toFixed(1)}_${list[0].vertices[0].y.toFixed(1)}`;
    list.forEach((w) => { w.insertInstanceId = id; });
  });
}

/** 是否启用缺口式窗户推断（false=仅使用 DWG 返回的墙体和窗户数据，避免挤出异常） */
export const INFER_GAP_WINDOWS = false;

const COLLINEAR_EPS = 0.05;

/** 两线段是否共线（方向平行且可投影到同一直线） */
function areCollinear(p1, p2, q1, q2) {
  const dx1 = p2.x - p1.x;
  const dy1 = p2.y - p1.y;
  const dx2 = q2.x - q1.x;
  const dy2 = q2.y - q1.y;
  const len1 = Math.hypot(dx1, dy1) || 1e-9;
  const len2 = Math.hypot(dx2, dy2) || 1e-9;
  const u1 = dx1 / len1;
  const v1 = dy1 / len1;
  const u2 = dx2 / len2;
  const v2 = dy2 / len2;
  if (Math.abs(u1 * v2 - v1 * u2) > COLLINEAR_EPS) return false;
  const toQ1 = (q1.x - p1.x) * v1 - (q1.y - p1.y) * u1;
  return Math.abs(toQ1) < Math.max(COLLINEAR_EPS * len1, 0.1);
}

/** 沿线段方向的投影坐标 */
function projectCoord(x, y, s1x, s1y, s2x, s2y) {
  const dx = s2x - s1x;
  const dy = s2y - s1y;
  return (x - s1x) * dx + (y - s1y) * dy;
}

/** 将多段线拆成逐边线段，用于缺口检测（含闭合多段线的每条边） */
function expandToSegments(walls) {
  const segs = [];
  walls.forEach((w) => {
    if (isWindowWall(w)) return;
    const v = w.vertices || [];
    const n = v.length;
    if (n < 2) return;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (!w.closed && j === 0) break;
      const p1 = v[i];
      const p2 = v[j];
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (len < 1e-6) continue;
      segs.push({
        p1,
        p2,
        wallRef: w,
        segKey: `${w.id || ''}_${i}`,
        wallIndex: segs.length
      });
    }
  });
  return segs;
}

/**
 * 从墙体缺口推断窗户：找出共线墙段之间的缺口，生成 GAP_WINDOW 类型的窗户墙
 * 支持 LINE 及 LWPOLYLINE（多段线内相邻边之间的缺口）
 */
export function inferWindowsFromGaps(walls) {
  const segments = expandToSegments(
    walls.filter((w) => w.vertices && w.vertices.length >= 2)
  );
  if (segments.length < 2) return;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  walls.forEach((w) => {
    (w.vertices || []).forEach((v) => {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    });
  });
  const dim = Math.max(maxX - minX, maxY - minY, 1);
  const GAP_MIN = dim * 0.0002;
  const GAP_MAX = dim * 0.45;

  const added = [];
  const used = new Set();

  for (let i = 0; i < segments.length; i++) {
    if (used.has(i)) continue;
    const sa = segments[i];
    const { p1: a1, p2: a2 } = sa;
    const ax1 = a1.x, ay1 = a1.y, ax2 = a2.x, ay2 = a2.y;
    const lenA = Math.hypot(ax2 - ax1, ay2 - ay1);
    if (lenA < 1e-6) continue;

    const collinear = [{ ...sa, i }];
    used.add(i);

    for (let j = i + 1; j < segments.length; j++) {
      if (used.has(j)) continue;
      const sb = segments[j];
      if (areCollinear(a1, a2, sb.p1, sb.p2)) {
        collinear.push({ ...sb, i: j });
        used.add(j);
      }
    }

    if (collinear.length < 2) {
      used.delete(i);
      continue;
    }

    const s1x = ax1, s1y = ay1, s2x = ax2, s2y = ay2;

    const points = [];
    collinear.forEach((c) => {
      points.push({ x: c.p1.x, y: c.p1.y, segKey: c.segKey });
      points.push({ x: c.p2.x, y: c.p2.y, segKey: c.segKey });
    });

    points.sort((p, q) => projectCoord(p.x, p.y, s1x, s1y, s2x, s2y) - projectCoord(q.x, q.y, s1x, s1y, s2x, s2y));

    for (let k = 0; k < points.length - 1; k++) {
      const curr = points[k];
      const next = points[k + 1];
      const dist = Math.hypot(next.x - curr.x, next.y - curr.y);
      const isDiffSegment = curr.segKey !== next.segKey;
      if (dist >= GAP_MIN && dist <= GAP_MAX && isDiffSegment) {
        const midX = (curr.x + next.x) / 2;
        const midY = (curr.y + next.y) / 2;
        const dx = s2x - s1x;
        const dy = s2y - s1y;
        const L = Math.hypot(dx, dy) || 1;
        const nx = -dy / L;
        const ny = dx / L;
        const off = Math.min(dist * 0.015, dim * 0.0008);
        const id = `gap_${added.length}_${midX.toFixed(3)}_${midY.toFixed(3)}`;
        const seg1 = {
          id: `gap_${id}_1`,
          vertices: [
            { x: curr.x + nx * off, y: curr.y + ny * off },
            { x: next.x + nx * off, y: next.y + ny * off }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        const seg2 = {
          id: `gap_${id}_2`,
          vertices: [
            { x: midX - (next.x - curr.x) * 0.4, y: midY - (next.y - curr.y) * 0.4 },
            { x: midX + (next.x - curr.x) * 0.4, y: midY + (next.y - curr.y) * 0.4 }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        const seg3 = {
          id: `gap_${id}_3`,
          vertices: [
            { x: curr.x - nx * off, y: curr.y - ny * off },
            { x: next.x - nx * off, y: next.y - ny * off }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        added.push(seg1, seg2, seg3);
      }
    }
  }

  const JOIN_EPS = dim * 0.001;
  const collinearGroups = [];
  const segUsed = new Set();

  for (let i = 0; i < segments.length; i++) {
    if (segUsed.has(i)) continue;
    const sa = segments[i];
    const group = [sa];
    segUsed.add(i);

    for (let j = i + 1; j < segments.length; j++) {
      if (segUsed.has(j)) continue;
      const sb = segments[j];
      if (areCollinear(sa.p1, sa.p2, sb.p1, sb.p2)) {
        group.push(sb);
        segUsed.add(j);
      }
    }
    if (group.length >= 2) collinearGroups.push(group);
  }

  collinearGroups.forEach((group) => {
    const s1x = group[0].p1.x, s1y = group[0].p1.y, s2x = group[0].p2.x, s2y = group[0].p2.y;
    group.sort((a, b) => {
      const ca = (a.p1.x + a.p2.x) / 2;
      const cb = (b.p1.x + b.p2.x) / 2;
      return projectCoord(ca, (a.p1.y + a.p2.y) / 2, s1x, s1y, s2x, s2y) -
        projectCoord(cb, (b.p1.y + b.p2.y) / 2, s1x, s1y, s2x, s2y);
    });

    for (let k = 0; k < group.length; k++) {
      const sb = group[k];
      const lenB = Math.hypot(sb.p2.x - sb.p1.x, sb.p2.y - sb.p1.y);
      if (lenB < GAP_MIN || lenB > GAP_MAX) continue;

      const prev = group[k - 1];
      const next = group[k + 1];
      const connPrev = prev && Math.hypot(prev.p2.x - sb.p1.x, prev.p2.y - sb.p1.y) < JOIN_EPS;
      const connNext = next && Math.hypot(sb.p2.x - next.p1.x, sb.p2.y - next.p1.y) < JOIN_EPS;

      if (connPrev && connNext) {
        const midX = (sb.p1.x + sb.p2.x) / 2;
        const midY = (sb.p1.y + sb.p2.y) / 2;
        const dx = sb.p2.x - sb.p1.x;
        const dy = sb.p2.y - sb.p1.y;
        const L = Math.hypot(dx, dy) || 1;
        const nx = -dy / L;
        const ny = dx / L;
        const off = Math.min(lenB * 0.015, dim * 0.0008);
        const id = `gap_bridge_${added.length}_${midX.toFixed(3)}_${midY.toFixed(3)}`;
        const seg1 = {
          id: `gap_${id}_1`,
          vertices: [
            { x: sb.p1.x + nx * off, y: sb.p1.y + ny * off },
            { x: sb.p2.x + nx * off, y: sb.p2.y + ny * off }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        const seg2 = {
          id: `gap_${id}_2`,
          vertices: [
            { x: midX - dx * 0.4, y: midY - dy * 0.4 },
            { x: midX + dx * 0.4, y: midY + dy * 0.4 }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        const seg3 = {
          id: `gap_${id}_3`,
          vertices: [
            { x: sb.p1.x - nx * off, y: sb.p1.y - ny * off },
            { x: sb.p2.x - nx * off, y: sb.p2.y - ny * off }
          ],
          closed: false,
          sourceBlock: 'GAP_WINDOW',
          insertInstanceId: id
        };
        added.push(seg1, seg2, seg3);
      }
    }
  });

  added.forEach((w) => walls.push(w));
}

/**
 * 从 DWG/DXF 解析出的窗户墙（块/图层线）推算中心、沿墙洞口长度与厚度，供 3D 窗户模型按尺寸贴合
 * @param {{ walls: Array, bounds?: object }} floorPlan
 * @param {{ windowModelId?: string, windowHeight?: number }} options - windowHeight 与户型同单位；默认 2800mm / 2.8m（墙高/层高）
 * @returns {Array<{ x:number, y:number, rotation:number, modelId:string, scaleX?:number, scaleY?:number, scale:number, dwgAuto?:boolean, dwgOpeningLength?:number, dwgOpeningHeight?:number }>}
 */
export function extractDwgWindowPlacements(floorPlan, options = {}) {
  const walls = floorPlan?.walls || [];
  if (!walls.length) return [];

  const boundsMaxDim = Math.max(
    floorPlan.bounds?.width || 10,
    floorPlan.bounds?.height || 10
  );
  const isMm = boundsMaxDim > 100;
  const windowModelId = options.windowModelId || 'window_1';
  const defaultWinHeight =
    options.windowHeight != null
      ? options.windowHeight
      : (isMm ? 2800 : 2.8);

  const minLen = isMm ? 150 : 0.15;
  const defaultThick = isMm ? 200 : 0.2;

  const segLen = (p1, p2) =>
    Math.hypot((p2.x || 0) - (p1.x || 0), (p2.y || 0) - (p1.y || 0));
  const midPt = (p1, p2) => ({
    x: ((p1.x || 0) + (p2.x || 0)) / 2,
    y: ((p1.y || 0) + (p2.y || 0)) / 2
  });

  const byKey = new Map();
  walls.forEach((w, wi) => {
    if (!isWindowWall(w)) return;
    if (w.sourceBlock === 'GAP_WINDOW') return;
    const v = w.vertices;
    if (!v || v.length < 2) return;
    const key =
      w.insertInstanceId != null ? String(w.insertInstanceId) : `_solo_${w.id || wi}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(w);
  });

  const results = [];

  byKey.forEach((list) => {
    const segs = list
      .map((w) => {
        const [p1, p2] = w.vertices;
        const len = segLen(p1, p2);
        return { p1, p2, w, len, mid: midPt(p1, p2), layer: w.layer };
      })
      .filter((s) => s.len >= minLen);

    if (!segs.length) return;

    const s0 = segs[0];
    const dx = (s0.p2.x || 0) - (s0.p1.x || 0);
    const dy = (s0.p2.y || 0) - (s0.p1.y || 0);
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L;
    const ny = dx / L;

    const withT = segs.map((s) => ({
      ...s,
      t: s.mid.x * nx + s.mid.y * ny
    }));
    withT.sort((a, b) => a.t - b.t);

    const openingLength = Math.max(...withT.map((s) => s.len));
    let thickness = Math.abs(withT[withT.length - 1].t - withT[0].t);
    if (thickness < minLen * 0.2) thickness = defaultThick;

    // 墙向 u 与法向 n 下，对所有线端点取 AABB 中心（与双线/三线窗户几何中心对齐）
    const udx = dx / L;
    const udy = dy / L;
    let minU = Infinity;
    let maxU = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    segs.forEach((s) => {
      [s.p1, s.p2].forEach((pt) => {
        const px = pt.x || 0;
        const py = pt.y || 0;
        const u = px * udx + py * udy;
        const n = px * nx + py * ny;
        minU = Math.min(minU, u);
        maxU = Math.max(maxU, u);
        minN = Math.min(minN, n);
        maxN = Math.max(maxN, n);
      });
    });
    const cu = (minU + maxU) / 2;
    const cn = (minN + maxN) / 2;
    const cx = cu * udx + cn * nx;
    const cy = cu * udy + cn * ny;
    const rotation = (Math.atan2(dy, dx) * 180) / Math.PI;

    results.push({
      x: cx,
      y: cy,
      rotation,
      modelId: windowModelId,
      scaleX: 1,
      scaleY: 1,
      scale: 1,
      dwgAuto: true,
      dwgOpeningLength: openingLength,
      dwgOpeningHeight: defaultWinHeight
    });
  });

  return results;
}
