/**
 * 3D 户型模型构建器（v4 — Marching Squares 轮廓法）
 *
 * 图片源墙体生成流程：
 * 1. 所有墙线段用粗笔画绘制到低分辨率离屏 Canvas → 自动合并平行/重叠线段
 * 2. Marching Squares 从二值位图中提取所有闭合轮廓（含外轮廓 + 房间孔洞）
 * 3. Douglas-Peucker 简化
 * 4. 按有向面积分类：外轮廓 / 孔洞 → THREE.Shape → ExtrudeGeometry
 */
import * as THREE from 'three';

// ==================== 参数 ====================

function getWallParams(bounds, sourceType) {
  const maxDim = Math.max(bounds.width || 10, bounds.height || 10);
  if (sourceType === 'image') {
    return { wallHeight: maxDim * 0.20, wallThickness: maxDim * 0.04, isMm: false };
  }
  const isMm = maxDim > 100;
  return {
    wallHeight: isMm ? 2800 : 2.8,
    wallThickness: isMm ? 120 : 0.12,
    isMm
  };
}

// ==================== 材质 ====================

export function createPreviewWallMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: 0x8899aa, transparent: true, opacity: 0.45,
    transmission: 0.3, roughness: 0.1, metalness: 0.05,
    thickness: 0.5, depthWrite: false, side: THREE.DoubleSide
  });
}

export function createFullWallMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xc8ccd0, roughness: 0.7, metalness: 0.02, side: THREE.DoubleSide
  });
}

export function createFloorMaterial(isPreview) {
  return new THREE.MeshStandardMaterial({
    color: isPreview ? 0x2a2e35 : 0x8b7d6b,
    roughness: isPreview ? 0.9 : 0.6,
    metalness: isPreview ? 0.05 : 0.02,
    side: THREE.DoubleSide
  });
}

export function createEdgeMaterial() {
  return new THREE.LineBasicMaterial({ color: 0xe0f7ff, transparent: true, opacity: 0.5 });
}

// ==================== Step 1: 墙线段 → 低分辨率位图 ====================

function wallsToBitmapGrid(walls, bounds, sourceType) {
  const bw = bounds.width || 1, bh = bounds.height || 1;
  const isCad = sourceType === 'cad';
  const bitmapRes = isCad ? 400 : 256;
  const scale = bitmapRes / Math.max(bw, bh);
  const gw = Math.max(4, Math.ceil(bw * scale));
  const gh = Math.max(4, Math.ceil(bh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = gw;
  canvas.height = gh;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, gw, gh);

  const maxPx = Math.max(gw, gh);
  const strokeW = isCad ? Math.max(maxPx * 0.007, 1.5) : Math.max(maxPx * 0.025, 2);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = strokeW;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const wall of walls) {
    const verts = wall.vertices || [];
    if (verts.length < 2) continue;
    ctx.beginPath();
    const a = verts[0];
    ctx.moveTo(
      (a.x - (bounds.minX || 0)) * scale,
      gh - (a.y - (bounds.minY || 0)) * scale
    );
    for (let i = 1; i < verts.length; i++) {
      const b = verts[i];
      ctx.lineTo(
        (b.x - (bounds.minX || 0)) * scale,
        gh - (b.y - (bounds.minY || 0)) * scale
      );
    }
    if (wall.closed) ctx.closePath();
    ctx.stroke();
  }

  const imgData = ctx.getImageData(0, 0, gw, gh);
  const pixels = imgData.data;
  const grid = new Uint8Array(gw * gh);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = pixels[i * 4] > 128 ? 1 : 0;
  }
  return { grid, gw, gh, scale };
}

// ==================== Step 2: Marching Squares 提取轮廓 ====================

const MS_SEGMENTS = [
  [],              // 0  (0000)
  [[3, 0]],        // 1  (BL)
  [[0, 1]],        // 2  (BR)
  [[3, 1]],        // 3  (BL+BR)
  [[1, 2]],        // 4  (TR)
  [[3, 0], [1, 2]],// 5  (BL+TR saddle)
  [[0, 2]],        // 6  (BR+TR)
  [[3, 2]],        // 7  (BL+BR+TR)
  [[2, 3]],        // 8  (TL)
  [[2, 0]],        // 9  (TL+BL)
  [[2, 3], [0, 1]],// 10 (TL+BR saddle)
  [[2, 1]],        // 11 (TL+BL+BR)
  [[1, 3]],        // 12 (TL+TR)
  [[1, 0]],        // 13 (TL+TR+BL)
  [[0, 3]],        // 14 (TL+TR+BR)
  []               // 15 (all)
];

function edgeMid(edge, cx, cy) {
  if (edge === 0) return [cx + 0.5, cy + 1];   // bottom
  if (edge === 1) return [cx + 1, cy + 0.5];   // right
  if (edge === 2) return [cx + 0.5, cy];        // top
  return [cx, cy + 0.5];                        // left
}

function marchingSquaresContours(grid, w, h) {
  const segs = [];
  for (let cy = 0; cy < h - 1; cy++) {
    for (let cx = 0; cx < w - 1; cx++) {
      const tl = grid[cy * w + cx] ? 1 : 0;
      const tr = grid[cy * w + cx + 1] ? 1 : 0;
      const br = grid[(cy + 1) * w + cx + 1] ? 1 : 0;
      const bl = grid[(cy + 1) * w + cx] ? 1 : 0;
      const cfg = (tl << 3) | (tr << 2) | (br << 1) | bl;
      for (const [e1, e2] of MS_SEGMENTS[cfg]) {
        segs.push({ from: edgeMid(e1, cx, cy), to: edgeMid(e2, cx, cy) });
      }
    }
  }
  if (!segs.length) return [];

  const R = 100;
  const pk = p => ((p[0] * R) | 0) + ',' + ((p[1] * R) | 0);
  const adj = new Map();
  for (let i = 0; i < segs.length; i++) {
    const kf = pk(segs[i].from), kt = pk(segs[i].to);
    if (!adj.has(kf)) adj.set(kf, []);
    if (!adj.has(kt)) adj.set(kt, []);
    adj.get(kf).push({ pt: segs[i].to, idx: i });
    adj.get(kt).push({ pt: segs[i].from, idx: i });
  }

  const used = new Uint8Array(segs.length);
  const contours = [];

  for (let si = 0; si < segs.length; si++) {
    if (used[si]) continue;
    used[si] = 1;
    const chain = [segs[si].from, segs[si].to];

    for (;;) {
      const last = chain[chain.length - 1];
      const neighbors = adj.get(pk(last)) || [];
      let found = false;
      for (const n of neighbors) {
        if (!used[n.idx]) {
          used[n.idx] = 1;
          chain.push(n.pt);
          found = true;
          break;
        }
      }
      if (!found) break;
      const f = chain[0], l = chain[chain.length - 1];
      if (Math.abs(l[0] - f[0]) < 0.2 && Math.abs(l[1] - f[1]) < 0.2) {
        chain.pop();
        break;
      }
    }
    if (chain.length >= 4) contours.push(chain);
  }
  return contours;
}

// ==================== Step 3: Douglas-Peucker 简化 ====================

function simplifyDP(pts, eps) {
  if (pts.length <= 3) return pts;
  let maxD = 0, maxI = 0;
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1];
  const dx = ex - sx, dy = ey - sy;
  const lenSq = dx * dx + dy * dy;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    let d;
    if (lenSq < 1e-6) { d = Math.hypot(px - sx, py - sy); }
    else {
      const t = Math.max(0, Math.min(1, ((px - sx) * dx + (py - sy) * dy) / lenSq));
      d = Math.hypot(px - (sx + t * dx), py - (sy + t * dy));
    }
    if (d > maxD) { maxD = d; maxI = i; }
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplifyDP(pts.slice(0, maxI + 1), eps);
  const right = simplifyDP(pts.slice(maxI), eps);
  return left.slice(0, -1).concat(right);
}

// ==================== Step 4: 轮廓 → THREE.Shape ====================

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) &&
        pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function contoursToShapes(rawContours, gw, gh, bounds, scale) {
  if (!rawContours.length) return [];

  const eps = Math.max(gw, gh) * 0.01;
  const simplified = rawContours
    .map(c => simplifyDP(c, eps))
    .filter(c => c.length >= 3);

  const toWorld = ([px, py]) => [
    px / scale + (bounds.minX || 0),
    (gh - py) / scale + (bounds.minY || 0)
  ];

  const polys = simplified.map(pts => {
    const wp = pts.map(toWorld);
    const area = signedArea(wp);
    return { pts: wp, area, absArea: Math.abs(area) };
  });

  const minArea = (bounds.width * bounds.height) * 0.0005;
  const valid = polys.filter(p => p.absArea > minArea);
  if (!valid.length) return [];

  valid.sort((a, b) => b.absArea - a.absArea);

  const outers = [];
  const holes = [];
  for (const p of valid) {
    if (p.area > 0) {
      outers.push(p);
    } else {
      holes.push(p);
    }
  }

  if (!outers.length) {
    const biggest = valid[0];
    biggest.pts = biggest.area < 0 ? biggest.pts.slice().reverse() : biggest.pts;
    biggest.area = Math.abs(biggest.area);
    outers.push(biggest);
    const idx = holes.indexOf(biggest);
    if (idx >= 0) holes.splice(idx, 1);
  }

  const shapes = [];
  for (const outer of outers) {
    const ring = outer.area > 0 ? outer.pts : outer.pts.slice().reverse();
    const shape = new THREE.Shape();
    shape.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) shape.lineTo(ring[i][0], ring[i][1]);
    shape.closePath();

    for (const hole of holes) {
      const sample = hole.pts[0];
      if (!pointInPolygon(sample, ring)) continue;
      const hring = hole.area < 0 ? hole.pts : hole.pts.slice().reverse();
      const path = new THREE.Path();
      path.moveTo(hring[0][0], hring[0][1]);
      for (let i = 1; i < hring.length; i++) path.lineTo(hring[i][0], hring[i][1]);
      path.closePath();
      shape.holes.push(path);
    }
    shapes.push(shape);
  }
  return shapes;
}

// ==================== 统一墙体构建（Marching Squares 轮廓法，适用所有源类型） ====================

function buildWallsViaContours(walls, bounds, wallHeight, material, sourceType) {
  const group = new THREE.Group();
  group.name = 'walls';

  try {
    const { grid, gw, gh, scale } = wallsToBitmapGrid(walls, bounds, sourceType);
    const rawContours = marchingSquaresContours(grid, gw, gh);
    const shapes = contoursToShapes(rawContours, gw, gh, bounds, scale);

    if (shapes.length) {
      for (const shape of shapes) {
        try {
          const geo = new THREE.ExtrudeGeometry(shape, {
            depth: wallHeight,
            bevelEnabled: false,
            curveSegments: 1,
            steps: 1
          });
          geo.rotateX(-Math.PI / 2);
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, material.clone());
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          group.add(mesh);
        } catch (_) { /* skip invalid shape */ }
      }
    }

    if (!group.children.length) {
      buildFallbackBoxWalls(group, walls, bounds, wallHeight, material);
    }
  } catch (err) {
    console.warn('Marching squares failed, using fallback:', err);
    buildFallbackBoxWalls(group, walls, bounds, wallHeight, material);
  }

  return group;
}

function buildFallbackBoxWalls(group, walls, bounds, wallHeight, material) {
  const maxDim = Math.max(bounds.width || 1, bounds.height || 1);
  const ht = maxDim * 0.02;
  const positions = [];
  const indices = [];
  let vi = 0;

  for (const wall of walls) {
    const verts = wall.vertices || [];
    if (verts.length < 2) continue;
    for (let i = 0; i < verts.length - 1; i++) {
      const a = verts[i], b = verts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (-dy / len) * ht, ny = (dx / len) * ht;
      const v = [
        [a.x + nx, 0, -(a.y + ny)], [b.x + nx, 0, -(b.y + ny)],
        [b.x - nx, 0, -(b.y - ny)], [a.x - nx, 0, -(a.y - ny)],
        [a.x + nx, wallHeight, -(a.y + ny)], [b.x + nx, wallHeight, -(b.y + ny)],
        [b.x - nx, wallHeight, -(b.y - ny)], [a.x - nx, wallHeight, -(a.y - ny)]
      ];
      for (const p of v) positions.push(p[0], p[1], p[2]);
      const base = vi;
      indices.push(base, base + 1, base + 5, base, base + 5, base + 4);
      indices.push(base + 2, base + 3, base + 7, base + 2, base + 7, base + 6);
      indices.push(base + 3, base, base + 4, base + 3, base + 4, base + 7);
      indices.push(base + 1, base + 2, base + 6, base + 1, base + 6, base + 5);
      indices.push(base + 4, base + 5, base + 6, base + 4, base + 6, base + 7);
      indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
      vi += 8;
    }
  }
  if (positions.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material.clone());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// ==================== 辅助 ====================

function createFloorFromPolygon(polygon, material) {
  if (!polygon || polygon.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(polygon[0].x, polygon[0].y);
  for (let i = 1; i < polygon.length; i++) shape.lineTo(polygon[i].x, polygon[i].y);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return new THREE.Mesh(geo, material);
}

// ==================== 主入口 ====================

export function buildFloorPlan3D(floorPlan, options = {}) {
  const { isPreview = false } = options;
  const group = new THREE.Group();
  group.name = 'floorPlanModel';
  if (!floorPlan?.walls?.length) return group;

  const { bounds, sourceType } = floorPlan;
  const { wallHeight, wallThickness, isMm } = getWallParams(bounds, sourceType);
  const scaleVal = 1 / Math.max(bounds.width || 10, bounds.height || 10);

  console.log('[buildFloorPlan3D] 开始构建:', {
    sourceType, wallCount: floorPlan.walls.length,
    bounds, wallHeight, wallThickness, scaleVal
  });

  const wallMat = isPreview ? createPreviewWallMaterial() : createFullWallMaterial();
  const edgeMat = createEdgeMaterial();

  const wallGroup = buildWallsViaContours(floorPlan.walls, bounds, wallHeight, wallMat, sourceType);
  console.log('[buildFloorPlan3D] 墙体构建完成, meshCount:', wallGroup.children.length);

  if (wallGroup.children.length) {
    const edgeChildren = [];
    wallGroup.children.forEach(child => {
      if (!child.isMesh) return;
      try {
        const edge = new THREE.EdgesGeometry(child.geometry, 15);
        edgeChildren.push(new THREE.LineSegments(edge, edgeMat.clone()));
      } catch (_) { /* skip */ }
    });
    edgeChildren.forEach(e => wallGroup.add(e));
    group.add(wallGroup);
  }

  const floorMat = createFloorMaterial(isPreview);
  const floorsGroup = new THREE.Group();
  floorsGroup.name = 'floors';
  if (floorPlan.rooms?.length) {
    floorPlan.rooms.forEach(room => {
      const poly = room.polygon || room.points;
      if (!poly || poly.length < 3) return;
      const fm = createFloorFromPolygon(poly, floorMat.clone());
      if (fm) floorsGroup.add(fm);
    });
  } else {
    const b = bounds;
    const gp = [
      { x: b.minX || 0, y: b.minY || 0 },
      { x: b.maxX || b.width, y: b.minY || 0 },
      { x: b.maxX || b.width, y: b.maxY || b.height },
      { x: b.minX || 0, y: b.maxY || b.height }
    ];
    const gm = createFloorFromPolygon(gp, floorMat);
    if (gm) { gm.position.y = -0.01; floorsGroup.add(gm); }
  }
  group.add(floorsGroup);

  group.scale.setScalar(scaleVal);
  group.userData = {
    wallHeight, wallThickness, isMm, scaleVal, bounds, sourceType,
    rooms: floorPlan.rooms || [],
    doors: floorPlan.doors || [],
    windows: floorPlan.windows || []
  };
  return group;
}

// ==================== 场景辅助 ====================

export function setupLighting(scene, isPreview) {
  const ambient = new THREE.AmbientLight(0xffffff, isPreview ? 0.35 : 0.5);
  scene.add(ambient);
  const hemi = new THREE.HemisphereLight(0xc8d8f0, 0x303840, isPreview ? 0.45 : 0.65);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e8, isPreview ? 0.65 : 1.0);
  sun.position.set(5, 10, 7);
  sun.castShadow = !isPreview;
  if (sun.castShadow) {
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 50;
    const d = 15;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
  }
  scene.add(sun);
  return { ambient, hemi, sun };
}

export function createBackgroundTexture(presetKey) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  const stops = presetKey === 'light'
    ? [[0, '#2a3d58'], [0.35, '#1e2c40'], [0.68, '#121a28'], [1, '#0a1018']]
    : [[0, '#1e2a3d'], [0.38, '#141c2c'], [0.72, '#0c1320'], [1, '#080d18']];
  const g = ctx.createRadialGradient(256, 271, 0, 256, 271, 369);
  stops.forEach(([t, col]) => g.addColorStop(t, col));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  return { texture: new THREE.CanvasTexture(c), canvas: c, ctx };
}
