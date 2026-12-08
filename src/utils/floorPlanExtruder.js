/**
 * 户型图挤出建模模块
 * 将 2D 户型图数据挤出为 Three.js 3D 墙体
 */
import * as THREE from 'three';
import { CSG } from 'three-csg-ts';
import { SimplifyModifier } from 'three/examples/jsm/modifiers/SimplifyModifier.js';

/** 风格更改.md §1：全透射、零粗糙、极薄厚度，消蒙层 */
export function createDefaultWallMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    metalness: 0,
    roughness: 0,
    transmission: 1.0,
    thickness: 0.01,
    ior: 1.5,
    attenuationColor: 0xffffff,
    attenuationDistance: 20.0,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
    envMapIntensity: 2.5,
    specularIntensity: 2.0,
    clearcoat: 0,
    clearcoatRoughness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 1
  });
}
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { union } from 'martinez-polygon-clipping';
import { isWindowWall, isDoorWall } from '@/utils/floorPlanUtils';

const GEOMETRY_SIMPLIFIER = new SimplifyModifier();

/** 挤出墙与 GLB 墙一致：opaque 先画、玻璃后画，减轻旋转时透明排序错误 */
const WALL_GLASS_RENDER_ORDER = 10;
const WALL_EDGE_LINE_RENDER_ORDER = 1000;

function applyWallGlassSortAndDepth(mesh) {
  if (!mesh || !mesh.isMesh) return;
  mesh.renderOrder = WALL_GLASS_RENDER_ORDER;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  mats.forEach((mat) => {
    if (mat && mat.isMeshPhysicalMaterial) {
      mat.depthWrite = false;
      mat.depthTest = true;
    }
  });
}

function styleExtrudedWallEdgeLine(line) {
  if (!line) return;
  line.renderOrder = WALL_EDGE_LINE_RENDER_ORDER;
  if (line.material) {
    line.material.depthWrite = false;
    line.material.depthTest = true;
  }
}

/**
 * 挤出后几何简化：只在高面数时降面，避免低模被过度破坏
 * @param {THREE.BufferGeometry} geometry
 * @param {number} ratio 保留比例（0~1）
 * @returns {THREE.BufferGeometry}
 */
function simplifyExtrudedGeometry(geometry, ratio = 0.72) {
  if (!geometry || !geometry.attributes?.position) return geometry;
  const vertexCount = geometry.attributes.position.count || 0;
  if (vertexCount < 800) return geometry;
  const keep = Math.max(300, Math.floor(vertexCount * Math.max(0.15, Math.min(ratio, 0.95))));
  const removeCount = Math.max(0, vertexCount - keep);
  if (removeCount <= 0) return geometry;
  try {
    const src = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    const simplified = GEOMETRY_SIMPLIFIER.modify(src, removeCount);
    simplified.computeVertexNormals();
    if (src !== geometry) src.dispose();
    return simplified;
  } catch (_) {
    return geometry;
  }
}

/**
 * 计算简单多边形面积（二维）
 * @param {Array<[number,number]>} ring
 * @returns {number}
 */
function ringArea2D(ring) {
  if (!ring || ring.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

/**
 * 多边形质心（用于放点光源）
 * @param {Array<[number,number]>} ring
 * @returns {{x:number,y:number}}
 */
function ringCentroid2D(ring) {
  if (!ring || ring.length < 3) return { x: 0, y: 0 };
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const cross = p[0] * q[1] - q[0] * p[1];
    a += cross;
    cx += (p[0] + q[0]) * cross;
    cy += (p[1] + q[1]) * cross;
  }
  a = a / 2;
  if (Math.abs(a) < 1e-12) {
    // 退化：用包围盒中心兜底
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    ring.forEach((p) => {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    });
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/**
 * 从 martinez union 的 merged 多边形结果里提取房间洞孔
 * @param {any} merged martinez-polygon-clipping 输出
 * @param {boolean} isMm 单位判断
 * @returns {Array<{ id:string, center:{x:number,y:number}, polygon:Array<[number,number]>, area:number }>}
 */
function extractRoomsFromMergedPolygons(merged, isMm) {
  const rooms = [];
  if (!merged || merged.length === 0) return rooms;

  const isMultiPolygon =
    Array.isArray(merged[0]) &&
    Array.isArray(merged[0][0]) &&
    Array.isArray(merged[0][0][0]);

  const minArea = isMm ? 30000 : 0.3; // 过滤极小洞孔（标注/噪声）

  const polys = isMultiPolygon ? merged : [merged];
  let idx = 1;
  polys.forEach((poly) => {
    if (!poly || poly.length < 2) return;
    for (let hIdx = 1; hIdx < poly.length; hIdx++) {
      const hole = poly[hIdx];
      if (!hole || hole.length < 3) continue;
      const area = ringArea2D(hole);
      if (area < minArea) continue;
      const center = ringCentroid2D(hole);
      rooms.push({
        id: `room_${idx++}`,
        center,
        polygon: hole,
        area
      });
    }
  });
  return rooms;
}

/**
 * 将户型图挤出为 3D 墙体 Group
 * @param {Object} floorPlan - 户型图数据 { walls, bounds }
 * @param {Object} options - 挤出选项
 * @param {number} options.wallHeight - 墙体高度，默认 2.8
 * @param {number} options.wallThickness - 墙厚，默认 0.02（用于线段型墙体）
 * @param {number} options.scale - 整体缩放，默认 1
 * @param {THREE.Material} options.material - 墙体材质
 * @returns {THREE.Group}
 */
export function extrudeFloorPlan(floorPlan, options = {}) {
  /* eslint-disable no-unused-vars -- wallHeight/wallThickness 通过 wallDefaults 传给 getWallParams */
  const {
    wallHeight = 2.8,
    wallThickness = 0.08,
    scale = 1,
    /** 可选：{ offsetX, offsetY, scale } 用于统一 2D/3D 坐标系 */
    layout = null,
    /** 轮廓挤出模式：拓扑寻路+轮廓追踪，消除凸包抹平问题（解决方法.md） */
    useContourMode = true,
    /** 可选：手动指定门洞 { center:{x,y}, dir:{x,y}, width:number, layer?:string } */
    mainDoorOverride = null,
    // 数字孪生风格：半透明天青、毛玻璃质感、顶部发光描边
    material = createDefaultWallMaterial()
  } = options;
  /* eslint-enable no-unused-vars */

  const group = new THREE.Group();
  let walls = floorPlan.walls || [];

  // 可选：应用 layout 变换统一坐标
  if (layout) {
    walls = walls.map((w) => ({
      ...w,
      vertices: (w.vertices || []).map((v) => applyLayoutTransform(v, layout))
    }));
  }

  const ptKey = (p) => `${Math.round(p.x * 10000)}_${Math.round(p.y * 10000)}`;
  const seenSeg = new Set();

  // 判断单位：bounds 最大维度 >100 视为毫米
  const boundsMaxDim = Math.max(
    floorPlan.bounds?.width || 10,
    floorPlan.bounds?.height || 10
  );
  const isMm = boundsMaxDim > 100;
  const wallDefaults = { wallHeight, wallThickness }; // 供 getWallParams 未知图层回退
  const mainDoor = mainDoorOverride || detectMainDoorSegment(walls);

  // 双线法挤出模式：中心线→双线矩形→布尔合并→挤出（解决方法.md）
  if (useContourMode) {
    const snappedWalls = snapCenterLines(walls, boundsMaxDim);
    const { polygons: merged, height: wallHeight } = buildDoubleLineWalls(snappedWalls, isMm, wallDefaults);
    if (merged && merged.length > 0) {
      const mainDoorSpec = buildMainDoorOpeningSpec(mainDoor, isMm, wallDefaults, snappedWalls, wallHeight);
      const rooms = extractRoomsFromMergedPolygons(merged, isMm);
      /** 挤出斜角会在顶角/双面处产生共面细条，与 Edges/transmission 叠加重度 Z-fighting；一体挤出不需要 bevel */
      const wallGroup = extrudeMergedWalls(merged, wallHeight, material, {
        disableBevel: true
      });
      if (wallGroup && wallGroup.children.length > 0) {
        if (mainDoorSpec) applyMainDoorCsgAndAddDoor(wallGroup, mainDoorSpec, wallHeight, isMm, wallDefaults);
        group.add(wallGroup);
        group.userData.rooms = rooms;
        group.userData.mainDoorOpeningRing = mainDoorSpec?.ring || null;
        group.scale.setScalar(scale);
        return group;
      }
    }
  }

  const windowGroups = new Map();
  walls.forEach((w) => {
    if (!isWindowWall(w) || !w.insertInstanceId) return;
    const list = windowGroups.get(w.insertInstanceId) || [];
    list.push(w);
    windowGroups.set(w.insertInstanceId, list);
  });
  const processedWindowIds = new Set();
  windowGroups.forEach((list, id) => {
    if (list.length >= 2) processedWindowIds.add(id);
  });

  // 墙带：先建立 stripWallsUsed，供后续排除
  const stripWallsUsed = new Set();
  const wallStrips = buildWallStrips(walls);
  wallStrips.forEach((strip) => {
    (strip.sources || []).forEach((w) => stripWallsUsed.add(w));
  });

  const segsForMerge = [];
  walls.forEach((wall) => {
    if (!wall.vertices || wall.vertices.length < 2) return;

    if (isWindowWall(wall) && wall.insertInstanceId && processedWindowIds.has(wall.insertInstanceId)) {
      const list = windowGroups.get(wall.insertInstanceId);
      if (list) {
        list.forEach((w) => {
          const [a, b] = w.vertices;
          const { thickness: winT, height: winH } = getWallParams(w.layer, isMm, wallDefaults);
          const geom = createLineWallGeometry(a, b, winT * 0.5, winH);
          if (geom) {
            const windowMat = material.clone();
            windowMat.opacity = 1;
            windowMat.transmission = WINDOW_WALL_TRANSMISSION;
            windowMat.color.setHex(0xe8f4fc);
            windowMat.side = THREE.DoubleSide;
            windowMat.depthWrite = false;
            windowMat.depthTest = true;
            addWallWithEdges(group, geom, windowMat);
          }
        });
      }
      return;
    }
    if (isDoorWall(wall)) return;
    if (isWindowWall(wall)) return;
    if (wall.skipExtrude) return;
    if (stripWallsUsed.has(wall)) return;

    const v = wall.vertices;
    for (let i = 0; i < v.length - 1; i++) {
      const a = v[i];
      const b = v[i + 1];
      const sk = `${ptKey(a)}-${ptKey(b)}`;
      if (seenSeg.has(sk)) continue;
      seenSeg.add(sk);
      segsForMerge.push({ p1: a, p2: b, layer: wall.layer });
    }
    if (wall.closed && v.length >= 3) {
      const a = v[v.length - 1];
      const b = v[0];
      const sk = `${ptKey(a)}-${ptKey(b)}`;
      if (!seenSeg.has(sk)) {
        seenSeg.add(sk);
        segsForMerge.push({ p1: a, p2: b, layer: wall.layer });
      }
    }
  });

  // 共线墙段合并 + 顶点吸附（解决方法.md）
  let mergedRuns = mergeCollinearSegments(segsForMerge);
  mergedRuns = snapToIntersections(mergedRuns, boundsMaxDim);
  mergedRuns = snapWallCorners(mergedRuns, boundsMaxDim);
  const refPts = [];
  mergedRuns.forEach((r) => refPts.push(r.p1, r.p2));
  wallStrips.forEach((strip) => strip.vertices.forEach((v) => refPts.push(v)));
  const snapEps = isMm ? 5 : 0.005;

  // 墙带几何体（顶点吸附到线墙）
  wallStrips.forEach((strip) => {
    const { vertices, sources } = strip;
    const snappedV = refPts.length > 0 ? snapVertices(vertices, refPts, snapEps) : vertices;
    const srcLayer = (sources && sources[0] && sources[0].layer) || '';
    const { height: stripHeight } = getWallParams(srcLayer, isMm, wallDefaults);
    const geometry = createPolygonWallGeometry(snappedV, true, stripHeight);
    if (geometry) {
      addWallWithEdges(group, geometry, material.clone());
    }
  });

  mergedRuns.forEach((run) => {
    const { thickness: runT, height: runH } = getWallParams(run.layer, isMm, wallDefaults);
    const geom = createLineWallGeometry(run.p1, run.p2, runT, runH);
    if (geom) addWallWithEdges(group, geom, material.clone());
  });

  walls.forEach((wall) => {
    if (!wall.vertices || wall.vertices.length < 3) return;
    if (wall.skipExtrude || isWindowWall(wall) || !wall.closed) return;
    const snappedV = refPts.length > 0 ? snapVertices(wall.vertices, refPts, snapEps) : wall.vertices;
    const { height: polyH } = getWallParams(wall.layer, isMm, wallDefaults);
    const geometry = createPolygonWallGeometry(snappedV, true, polyH);
    if (geometry) addWallWithEdges(group, geometry, material.clone());
  });
  group.scale.setScalar(scale);
  // 几何体已在创建时 rotateX(-π/2)，使挤出方向 Z 转为 Y(上)
  return group;
}

/** 选“正门”候选：门线里最长的一段 */
function detectMainDoorSegment(walls) {
  if (!walls || !walls.length) return null;
  let best = null;
  let bestLen = 0;
  walls.forEach((w) => {
    if (!isDoorWall(w) || w.skipExtrude) return;
    const v = w.vertices || [];
    if (v.length < 2) return;
    for (let i = 0; i < v.length - 1; i++) {
      const a = v[i];
      const b = v[i + 1];
      const len = Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
      if (len > bestLen) {
        bestLen = len;
        best = { p1: a, p2: b, layer: w.layer };
      }
    }
  });
  return best;
}

/** 构造正门洞参数（用于 3D CSG 和调试线框） */
/**
 * @param {object|null} wallsForGap - 与 extrude 相同的墙数据，用于空隙门洞时估算切割深度
 * @param {number|null} buildingWallHeight - 挤出墙高；门洞竖向净高默认取其 0.75
 */
function buildMainDoorOpeningSpec(mainDoor, isMm, wallDefaults, wallsForGap = null, buildingWallHeight = null) {
  if (!mainDoor) return null;
  let center = null;
  let ux = 0;
  let uy = 0;
  let doorWidth = 0;
  let layer = mainDoor.layer;
  if (mainDoor.center && mainDoor.dir && mainDoor.width != null) {
    center = { x: Number(mainDoor.center.x) || 0, y: Number(mainDoor.center.y) || 0 };
    const dx = Number(mainDoor.dir.x) || 0;
    const dy = Number(mainDoor.dir.y) || 0;
    const l = Math.hypot(dx, dy) || 1e-9;
    ux = dx / l;
    uy = dy / l;
    doorWidth = Math.max(Number(mainDoor.width) || 0, isMm ? 300 : 0.3);
  } else {
    const { p1, p2 } = mainDoor;
    const len = Math.hypot((p2.x || 0) - (p1.x || 0), (p2.y || 0) - (p1.y || 0));
    if (len < (isMm ? 300 : 0.3)) return null;
    ux = ((p2.x || 0) - (p1.x || 0)) / len;
    uy = ((p2.y || 0) - (p1.y || 0)) / len;
    center = { x: ((p1.x || 0) + (p2.x || 0)) * 0.5, y: ((p1.y || 0) + (p2.y || 0)) * 0.5 };
    doorWidth = len;
  }
  const { thickness } = getWallParams(layer, isMm, wallDefaults);
  let openDepth = Math.max(thickness * 1.35, isMm ? 220 : 0.22);
  const inGap = !!(mainDoor.inGap || mainDoor.placementMode === 'gap');
  /** 用户在 2D 上两点贴墙定的门洞：保持 dir/width，只做贯通深度估算，不自动换向、不裁窄门宽 */
  const twoPointAlign = !!(mainDoor.twoPointAlign || mainDoor.pickTwoPoint);
  let slitDepthCorrected = false;
  if (inGap) {
    if (wallsForGap && wallsForGap.length) {
      if (twoPointAlign) {
        openDepth = Math.max(
          openDepth,
          estimateGapDepthAlongNormal(center, ux, uy, wallsForGap, isMm, wallDefaults)
        );
      } else {
        const picked = pickGapDoorAxes(center, ux, uy, wallsForGap, isMm, wallDefaults);
        ux = picked.ux;
        uy = picked.uy;
        const sideMargin = isMm ? 220 : 0.22;
        const maxW = Math.max(picked.clearWidth - sideMargin, isMm ? 200 : 0.2);
        doorWidth = Math.min(doorWidth, maxW);
        openDepth = Math.max(
          openDepth,
          estimateGapDepthAlongNormal(center, ux, uy, wallsForGap, isMm, wallDefaults)
        );
      }
    } else {
      openDepth = Math.max(openDepth, isMm ? 1600 : 1.6);
    }
    if (wallsForGap && wallsForGap.length) {
      const beforeSlit = openDepth;
      openDepth = correctGapOpenDepthForCollinearSlit(
        center,
        ux,
        uy,
        openDepth,
        doorWidth,
        layer,
        wallsForGap,
        isMm,
        wallDefaults
      );
      slitDepthCorrected = openDepth !== beforeSlit;
    }
  }
  const halfW = doorWidth * 0.5 + (isMm ? (inGap ? 10 : 15) : inGap ? 0.01 : 0.015);
  const nx = -uy;
  const ny = ux;
  const ax = center.x - ux * halfW;
  const ay = center.y - uy * halfW;
  const bx = center.x + ux * halfW;
  const by = center.y + uy * halfW;
  const wh0 =
    buildingWallHeight != null && buildingWallHeight > 0
      ? buildingWallHeight
      : isMm
        ? (wallDefaults.wallHeight ?? 2800)
        : (wallDefaults.wallHeight ?? 2.8);
  const lineFootprintHalf =
    (getWallParams(layer, isMm, wallDefaults).thickness * 2.05 + (isMm ? 85 : 0.085)) * 0.25;
  const ringDepthHalf = inGap ? Math.min(openDepth * 0.5, lineFootprintHalf) : openDepth * 0.5;
  const hx = nx * ringDepthHalf;
  const hy = ny * ringDepthHalf;
  const ring = [
    [ax + hx, ay + hy],
    [bx + hx, by + hy],
    [bx - hx, by - hy],
    [ax - hx, ay - hy],
    [ax + hx, ay + hy]
  ];
  let doorHeight = wh0 * 0.75;
  if (mainDoor.doorHeight != null && Number(mainDoor.doorHeight) > 0) {
    doorHeight = Number(mainDoor.doorHeight);
  }
  doorHeight = Math.min(Math.max(doorHeight, wh0 * 0.35), wh0 * 0.95);
  return {
    center,
    dir: { x: ux, y: uy },
    width: doorWidth,
    depth: openDepth,
    doorHeight,
    ring,
    inGap,
    twoPointAlign,
    slitDepthCorrected
  };
}

/**
 * 门洞贯通体参数：类比 Blender 中单独建一个立方体，再对每个墙 mesh 做「差集 / Difference」
 * 盒体覆盖门宽 × 穿透深度（缝 + 两道墙） × 门洞净高，中心对齐洞口中心、底贴地。
 */
function getDoorOpeningBrushParams(spec, openingH, isMm) {
  const { center, dir, width, depth, inGap } = spec;
  const alongX = dir.x;
  const alongZ = -dir.y;
  const yaw = Math.atan2(alongZ, alongX);
  const padW = inGap ? (isMm ? 12 : 0.012) : isMm ? 40 : 0.04;
  const padD = inGap ? (isMm ? 72 : 0.072) : isMm ? 60 : 0.06;
  const cutterW = width + padW;
  const cutterD = Math.max(depth * (inGap ? 1.06 : 1.22) + padD, isMm ? 300 : 0.3);
  return {
    cutterW,
    cutterD,
    yaw,
    px: center.x,
    py: openingH * 0.5,
    pz: -center.y
  };
}

/**
 * 缝上桥接/过梁：平面内深度按「双线墙带」尺度约束；系数约为原先一半以与两侧墙厚对齐。
 */
function getPlanDepthForBridgeLintel(spec, cutterD, isMm, wallDefaults = {}) {
  const { thickness: t } = getWallParams(spec.layer || '', isMm, wallDefaults);
  const base = Math.max(Number(spec.depth) || 0, isMm ? 220 : 0.22);
  const epsilon = isMm ? 90 : 0.09;
  const lineStripDepth = (t * 2.05 + (isMm ? 85 : 0.085)) * 0.5;
  let d = Math.min(cutterD, base + epsilon);
  if (spec.inGap) {
    d = Math.min(d, lineStripDepth);
  }
  return Math.max(isMm ? 160 : 0.16, d);
}

/** 每次布尔差集单独实例化 brush，避免库对 brush 改动导致第二道墙差集失败 */
function instantiateDoorOpeningBrush(brushParams, openingH) {
  const { cutterW, cutterD, yaw, px, py, pz } = brushParams;
  const geo = new THREE.BoxGeometry(cutterW, openingH, cutterD);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.position.set(px, py, pz);
  mesh.rotation.y = yaw;
  mesh.updateMatrix();
  mesh.updateMatrixWorld(true);
  mesh.name = '_DoorOpeningVolume';
  return mesh;
}

function disposeBrush(brush) {
  if (!brush) return;
  if (brush.geometry) brush.geometry.dispose();
  if (brush.material) {
    if (Array.isArray(brush.material)) brush.material.forEach((m) => m.dispose && m.dispose());
    else brush.material.dispose && brush.material.dispose();
  }
}

/**
 * three-csg-ts 用 mesh.matrix 变换顶点；必须先把世界/父级变换烘焙进几何，再做 union/subtract，否则会错位或破面。
 */
function meshWorldBakedCopy(mesh) {
  mesh.updateMatrixWorld(true);
  const geom = mesh.geometry.clone();
  geom.applyMatrix4(new THREE.Matrix4().copy(mesh.matrixWorld));
  const mat = Array.isArray(mesh.material)
    ? mesh.material.map((m) => m.clone())
    : mesh.material.clone();
  const out = new THREE.Mesh(geom, mat);
  out.matrix.identity();
  out.position.set(0, 0, 0);
  out.rotation.set(0, 0, 0);
  out.scale.set(1, 1, 1);
  out.updateMatrix();
  return out;
}

function disposeMeshDeep(m) {
  if (!m) return;
  if (m.geometry) m.geometry.dispose();
  if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose && x.dispose());
  else if (m.material && m.material.dispose) m.material.dispose();
}

/**
 * 缝上通高桥接体：宽度同门洞；深度宜用 getPlanDepthForBridgeLintel，勿直接用 cutterD。
 */
function createDoorGapBridgeMesh(spec, wallHeight, brushParams, depthAlongNormal) {
  const { cutterW, yaw } = brushParams;
  const depthD = depthAlongNormal != null ? depthAlongNormal : brushParams.cutterD;
  const { center } = spec;
  const geo = new THREE.BoxGeometry(cutterW, wallHeight, depthD);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.position.set(center.x, wallHeight * 0.5, -center.y);
  mesh.rotation.y = yaw;
  mesh.updateMatrix();
  mesh.updateMatrixWorld(true);
  return mesh;
}

/**
 * 先闭合后开洞（墙体设计.md）：
 * - 缝上门洞 inGap：meshWorld 烘焙 → union(各墙片 + 桥接体) → subtract(门洞占位) → 一体墙挖洞；失败则分片 subtract + 过梁。
 * - 非缝上（单墙门洞）：仅对各片 subtract。
 */
function applyMainDoorCsgAndAddDoor(wallGroup, spec, wallHeight, isMm, wallDefaults = {}) {
  if (!wallGroup || !spec) return;
  const { center, doorHeight, inGap } = spec;
  const openingH = Math.min(doorHeight, wallHeight * 0.95);
  const brushParams = getDoorOpeningBrushParams(spec, openingH, isMm);
  const { cutterW, cutterD, yaw } = brushParams;
  const planDepthBridgeLintel = getPlanDepthForBridgeLintel(spec, cutterD, isMm, wallDefaults);

  const bboxProbe = instantiateDoorOpeningBrush(brushParams, openingH);
  bboxProbe.updateMatrix();
  bboxProbe.updateMatrixWorld(true);
  const cutterBox = new THREE.Box3().setFromObject(bboxProbe);
  disposeBrush(bboxProbe);

  let csgWallHits = 0;
  let closeThenCutUsed = false;
  const MAX_LOCAL_WALLS = 8;

  const wallMatTemplate = wallGroup.children.find(
    (c) =>
      c.isMesh &&
      !c.userData?.isMainDoorModel &&
      !c.userData?.isMainDoorLintel
  )?.material;

  const collectHits = () =>
    wallGroup.children.filter((child) => {
      if (!child.isMesh) return false;
      if (child.userData?.isMainDoorModel || child.userData?.isMainDoorLintel) return false;
      const box = new THREE.Box3().setFromObject(child);
      return box.intersectsBox(cutterBox);
    });

  const hits = collectHits();
  const tryCloseThenCut = inGap && hits.length >= 1 && hits.length <= MAX_LOCAL_WALLS;

  if (tryCloseThenCut) {
    let bridgeRaw = null;
    let doorHoleRaw = null;
    try {
      bridgeRaw = createDoorGapBridgeMesh(spec, wallHeight, brushParams, planDepthBridgeLintel);
      const bakedBridge = meshWorldBakedCopy(bridgeRaw);
      disposeBrush(bridgeRaw);
      bridgeRaw = null;

      let acc = meshWorldBakedCopy(hits[0]);
      for (let i = 1; i < hits.length; i++) {
        const part = meshWorldBakedCopy(hits[i]);
        const mergedWalls = CSG.union(acc, part);
        disposeMeshDeep(acc);
        disposeMeshDeep(part);
        acc = mergedWalls;
      }
      const walled = CSG.union(acc, bakedBridge);
      disposeMeshDeep(acc);
      disposeMeshDeep(bakedBridge);
      acc = walled;

      doorHoleRaw = instantiateDoorOpeningBrush(brushParams, openingH);
      doorHoleRaw.updateMatrix();
      doorHoleRaw.updateMatrixWorld(true);
      const bakedHole = meshWorldBakedCopy(doorHoleRaw);
      disposeBrush(doorHoleRaw);
      doorHoleRaw = null;

      const finalMesh = CSG.subtract(acc, bakedHole);
      disposeMeshDeep(acc);
      disposeMeshDeep(bakedHole);

      finalMesh.material = Array.isArray(hits[0].material)
        ? hits[0].material.map((m) => m.clone())
        : hits[0].material.clone();
      finalMesh.castShadow = true;
      finalMesh.receiveShadow = true;
      finalMesh.position.set(0, 0, 0);
      finalMesh.rotation.set(0, 0, 0);
      finalMesh.scale.set(1, 1, 1);
      finalMesh.updateMatrix();
      try {
        finalMesh.geometry.computeVertexNormals();
      } catch (_) {
        /* noop */
      }
      hits.forEach((m) => {
        wallGroup.remove(m);
        if (m.geometry) m.geometry.dispose();
      });
      wallGroup.add(finalMesh);
      applyWallGlassSortAndDepth(finalMesh);
      csgWallHits = 1;
      closeThenCutUsed = true;
    } catch (e) {
      console.warn('门洞「先闭合后开洞」失败，改用分片差集:', e);
      if (bridgeRaw) disposeBrush(bridgeRaw);
      if (doorHoleRaw) disposeBrush(doorHoleRaw);
    }
  }

  if (!closeThenCutUsed) {
    const children = [...wallGroup.children];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child.isMesh) continue;
      if (child.userData?.isMainDoorModel || child.userData?.isMainDoorLintel) continue;
      const box = new THREE.Box3().setFromObject(child);
      if (!box.intersectsBox(cutterBox)) continue;
      const brush = instantiateDoorOpeningBrush(brushParams, openingH);
      try {
        const sub = CSG.subtract(child, brush);
        sub.material = Array.isArray(child.material) ? child.material.map((m) => m.clone()) : child.material.clone();
        sub.castShadow = true;
        sub.receiveShadow = true;
        sub.position.copy(child.position);
        sub.rotation.copy(child.rotation);
        sub.scale.copy(child.scale);
        try {
          sub.geometry.computeVertexNormals();
        } catch (_) {
          /* noop */
        }
        wallGroup.remove(child);
        wallGroup.add(sub);
        applyWallGlassSortAndDepth(sub);
        csgWallHits += 1;
      } catch (e) {
        console.warn('墙体门洞 CSG 失败，跳过该墙体片段:', e);
      } finally {
        disposeBrush(brush);
      }
    }
  }

  // 分片差集才补过梁；先闭合后开洞路径下山墙顶已在一体网格内
  const lintelClear = wallHeight - openingH;
  const minLintel = isMm ? 80 : 0.08;
  if (inGap && !closeThenCutUsed && lintelClear > minLintel && csgWallHits > 0) {
    let lintelMat = null;
    if (Array.isArray(wallMatTemplate)) {
      lintelMat = wallMatTemplate[0]?.clone ? wallMatTemplate[0].clone() : null;
    } else if (wallMatTemplate && typeof wallMatTemplate.clone === 'function') {
      lintelMat = wallMatTemplate.clone();
    }
    if (!lintelMat) lintelMat = createDefaultWallMaterial();
    const lintelGeo = new THREE.BoxGeometry(cutterW, lintelClear, planDepthBridgeLintel);
    const lintel = new THREE.Mesh(lintelGeo, lintelMat);
    lintel.position.set(center.x, openingH + lintelClear * 0.5, -center.y);
    lintel.rotation.y = yaw;
    lintel.castShadow = true;
    lintel.receiveShadow = true;
    lintel.userData.isMainDoorLintel = true;
    wallGroup.add(lintel);
    applyWallGlassSortAndDepth(lintel);
  }

  wallGroup.userData.mainDoorBrushDebug = {
    cutterW,
    cutterD,
    planDepthBridge: planDepthBridgeLintel,
    openingH,
    yaw,
    px: brushParams.px,
    py: brushParams.py,
    pz: brushParams.pz
  };
}

/** 窗户条带：略低于主墙 transmission，仅用物理透射区分 */
const WINDOW_WALL_TRANSMISSION = 0.92;

/**
 * 中心线顶点吸附：合并距离极近的顶点，保证墙角共点（解决方法.md 1）
 */
function snapCenterLines(walls, boundsMaxDim) {
  if (!walls || walls.length === 0) return walls;
  const isMm = boundsMaxDim > 100;
  const tolerance = isMm ? 5 : 0.005;

  const allPoints = [];
  walls.forEach((w) => {
    (w.vertices || []).forEach((p) => allPoints.push(p));
  });

  const snap = (p) => {
    let best = p;
    let minD = tolerance;
    for (const q of allPoints) {
      if (p === q) continue;
      const d = Math.hypot((p.x || 0) - (q.x || 0), (p.y || 0) - (q.y || 0));
      if (d < minD) {
        minD = d;
        best = q;
      }
    }
    return { x: best.x || 0, y: best.y || 0 };
  };

  return walls.map((w) => ({
    ...w,
    vertices: (w.vertices || []).map(snap)
  }));
}

/**
 * 单条线段 → 带厚度的矩形双线（解决方法.md 双线法）
 * 两端沿线段方向延伸 half，使相邻墙体矩形在转角处重叠，消除墙角空隙
 */
function lineToWallPolygon(p1, p2, thickness) {
  const x1 = p1.x || 0;
  const y1 = p1.y || 0;
  const x2 = p2.x || 0;
  const y2 = p2.y || 0;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1e-9;
  const half = thickness / 2;
  const nx = (-dy / len) * half;
  const ny = (dx / len) * half;
  // 延伸量：两端各延伸 half～1.5*half，锐角转角处空隙更大，取 1.5 以覆盖
  const extend = half * 1.5;
  const tx = (dx / len) * extend;
  const ty = (dy / len) * extend;
  const p1e = { x: x1 - tx, y: y1 - ty };
  const p2e = { x: x2 + tx, y: y2 + ty };

  return [
    [p1e.x + nx, p1e.y + ny],
    [p2e.x + nx, p2e.y + ny],
    [p2e.x - nx, p2e.y - ny],
    [p1e.x - nx, p1e.y - ny],
    [p1e.x + nx, p1e.y + ny]
  ];
}

/**
 * 合并所有墙体矩形为连续轮廓（含房间孔洞）
 */
function mergeWallPolygons(polygons) {
  if (!polygons || polygons.length === 0) return [];
  let merged = polygons[0];
  for (let i = 1; i < polygons.length; i++) {
    try {
      const result = union(merged, polygons[i]);
      if (result) merged = result;
    } catch (e) {
      console.warn('martinez union 失败:', e);
    }
  }
  return merged;
}

/**
 * 将平行双线墙段合并为单中心线，厚度取两线间距，消除长墙中间空隙（解决方法.md）
 * 支持多顶点 LWPOLYLINE：按段匹配平行且接近的线段对
 */
function mergeDoubleLineSegments(walls, isMm, wallDefaults) {
  const segs = [];
  walls.forEach((w) => {
    if (isWindowWall(w) || w.skipExtrude) return;
    const v = w.vertices || [];
    const { thickness, height } = getWallParams(w.layer, isMm, wallDefaults);
    const add = (a, b) => segs.push({ p1: a, p2: b, thickness, height, layer: w.layer, wallId: w.id });
    for (let i = 0; i < v.length - 1; i++) add(v[i], v[i + 1]);
    if (w.closed && v.length >= 3) add(v[v.length - 1], v[0]);
  });

  const distPointToLine = (p, a, b) => {
    const dx = (b.x || 0) - (a.x || 0);
    const dy = (b.y || 0) - (a.y || 0);
    const len = Math.hypot(dx, dy) || 1e-9;
    const t = (((p.x || 0) - (a.x || 0)) * dx + ((p.y || 0) - (a.y || 0)) * dy) / (len * len);
    const px = (a.x || 0) + t * dx;
    const py = (a.y || 0) + t * dy;
    return Math.hypot((p.x || 0) - px, (p.y || 0) - py);
  };
  const overlapAlong = (a1, a2, b1, b2) => {
    const dx = (a2.x || 0) - (a1.x || 0);
    const dy = (a2.y || 0) - (a1.y || 0);
    const len = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / len;
    const uy = dy / len;
    const proj = (p) => ((p.x || 0) - (a1.x || 0)) * ux + ((p.y || 0) - (a1.y || 0)) * uy;
    const aMin = Math.min(proj(a1), proj(a2));
    const aMax = Math.max(proj(a1), proj(a2));
    const bMin = Math.min(proj(b1), proj(b2));
    const bMax = Math.max(proj(b1), proj(b2));
    return Math.min(aMax, bMax) - Math.max(aMin, bMin) > len * 0.2;
  };

  const used = new Set();
  const result = [];
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    const s = segs[i];
    const a1 = s.p1;
    const a2 = s.p2;
    const dx1 = (a2.x || 0) - (a1.x || 0);
    const dy1 = (a2.y || 0) - (a1.y || 0);
    const len1 = Math.hypot(dx1, dy1) || 1e-9;

    let bestJ = -1;
    let bestDist = Infinity;
    for (let j = 0; j < segs.length; j++) {
      if (j === i || used.has(j)) continue;
      const t = segs[j];
      const b1 = t.p1;
      const b2 = t.p2;
      const dx2 = (b2.x || 0) - (b1.x || 0);
      const dy2 = (b2.y || 0) - (b1.y || 0);
      const len2 = Math.hypot(dx2, dy2) || 1e-9;
      const dot = (dx1 / len1) * (dx2 / len2) + (dy1 / len1) * (dy2 / len2);
      if (Math.abs(dot) < 0.98) continue;
      const d1 = distPointToLine(b1, a1, a2);
      const d2 = distPointToLine(b2, a1, a2);
      const avgDist = (d1 + d2) / 2;
      const tMin = isMm ? 5 : 0.005;
      const tMax = isMm ? 500 : 0.5;
      if (avgDist < tMin || avgDist > tMax) continue;
      if (!overlapAlong(a1, a2, b1, b2)) continue;
      if (avgDist < bestDist) {
        bestDist = avgDist;
        bestJ = j;
      }
    }

    if (bestJ >= 0) {
      used.add(i);
      used.add(bestJ);
      const t = segs[bestJ];
      const b1 = t.p1;
      const b2 = t.p2;
      const mid = (p, q) => ({ x: ((p.x || 0) + (q.x || 0)) / 2, y: ((p.y || 0) + (q.y || 0)) / 2 });
      const d11 = Math.hypot((a1.x || 0) - (b1.x || 0), (a1.y || 0) - (b1.y || 0));
      const d22 = Math.hypot((a2.x || 0) - (b2.x || 0), (a2.y || 0) - (b2.y || 0));
      const d12 = Math.hypot((a1.x || 0) - (b2.x || 0), (a1.y || 0) - (b2.y || 0));
      const d21 = Math.hypot((a2.x || 0) - (b1.x || 0), (a2.y || 0) - (b1.y || 0));
      const cm1 = d11 + d22 <= d12 + d21 ? mid(a1, b1) : mid(a1, b2);
      const cm2 = d11 + d22 <= d12 + d21 ? mid(a2, b2) : mid(a2, b1);
      const effThick = Math.max(bestDist, s.thickness);
      result.push({ p1: cm1, p2: cm2, thickness: effThick, height: s.height, layer: s.layer });
    } else {
      result.push(s);
    }
  }
  return result;
}

/**
 * 双线法：中心线→双线矩形→布尔合并→挤出（解决方法.md）
 * 先合并平行双线为单中心线，消除长墙中间空隙
 */
function buildDoubleLineWalls(walls, isMm, wallDefaults) {
  const wallPolygons = [];
  const heights = [];
  const segs = mergeDoubleLineSegments(walls, isMm, wallDefaults);
  const ptKey = (a, b) => {
    const ka = `${Math.round((a.x || 0) * 10000)}_${Math.round((a.y || 0) * 10000)}`;
    const kb = `${Math.round((b.x || 0) * 10000)}_${Math.round((b.y || 0) * 10000)}`;
    return ka < kb ? `${ka}-${kb}` : `${kb}-${ka}`;
  };
  const seen = new Set();

  segs.forEach((s) => {
    const k = ptKey(s.p1, s.p2);
    if (seen.has(k)) return;
    seen.add(k);
    wallPolygons.push([lineToWallPolygon(s.p1, s.p2, s.thickness)]);
    heights.push(s.height);
  });

  if (wallPolygons.length === 0) return { polygons: [], height: isMm ? 3000 : 3 };
  const merged = mergeWallPolygons(wallPolygons);
  const avgHeight = heights.length ? heights.reduce((s, h) => s + h, 0) / heights.length : (isMm ? 3000 : 3);

  return { polygons: merged, height: avgHeight };
}

/**
 * 将合并后的多边形挤出成 3D 墙体（外轮廓 + 孔洞=房间）
 */
function extrudeMergedWalls(merged, height, material, meshOpts = {}) {
  const { disableBevel = false } = meshOpts;
  const group = new THREE.Group();
  if (!merged || merged.length === 0) return group;

  const toMesh = (poly, h) => {
    if (!poly || poly.length < 1) return null;
    const ring = poly[0];
    if (!ring || ring.length < 3) return null;

    const shape = new THREE.Shape();
    shape.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) {
      shape.lineTo(ring[i][0], ring[i][1]);
    }
    shape.closePath();

    for (let hIdx = 1; hIdx < poly.length; hIdx++) {
      const hole = poly[hIdx];
      if (hole && hole.length >= 3) {
        const path = new THREE.Path();
        path.moveTo(hole[0][0], hole[0][1]);
        for (let i = 1; i < hole.length; i++) {
          path.lineTo(hole[i][0], hole[i][1]);
        }
        path.closePath();
        shape.holes.push(path);
      }
    }

    try {
      const isMmLocal = h > 1;
      const useBevel = !disableBevel;
      let geometry = new THREE.ExtrudeGeometry(shape, {
        depth: h,
        bevelEnabled: useBevel,
        bevelThickness: useBevel && isMmLocal ? 1 : 0.001,
        bevelSize: useBevel && isMmLocal ? 1 : 0.001,
        bevelSegments: useBevel ? 1 : 0,
        curveSegments: 4,
        steps: 1
      });
      geometry.rotateX(-Math.PI / 2);
      geometry = simplifyExtrudedGeometry(geometry, 0.68);
      try {
        const mergedGeo = mergeVertices(geometry, 1e-4);
        mergedGeo.computeVertexNormals();
        geometry.dispose();
        geometry = mergedGeo;
      } catch (_) {
        geometry.computeVertexNormals();
      }
      const mesh = new THREE.Mesh(geometry, material.clone());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      applyWallGlassSortAndDepth(mesh);
      return mesh;
    } catch (e) {
      console.warn('挤出失败:', e);
      return null;
    }
  };

  const isMultiPolygon = Array.isArray(merged[0]) && Array.isArray(merged[0][0]) && Array.isArray(merged[0][0][0]);
  if (isMultiPolygon) {
    merged.forEach((poly) => {
      const mesh = toMesh(poly, height);
      if (mesh) group.add(mesh);
    });
  } else {
    const mesh = toMesh(merged, height);
    if (mesh) group.add(mesh);
  }

  return group;
}

/**
 * 应用 layout 偏移和缩放（解决 解决方法.md 中坐标与缩放偏移问题）
 * 当 3D 需与 2D 视图使用相同坐标时，可传入 layout 对顶点做变换
 * @param {{x:number,y:number}} point - 原始点
 * @param {{offsetX:number, offsetY:number, scale:number}} layout
 * @returns {{x:number, y:number, z:number}}
 */
export function applyLayoutTransform(point, layout) {
  if (!layout || !point) return point;
  const ox = layout.offsetX ?? 0;
  const oy = layout.offsetY ?? 0;
  const s = layout.scale ?? 1;
  return {
    x: (point.x - ox) * s,
    y: (point.y - oy) * s,
    z: 0
  };
}

/**
 * 根据图层返回墙体/梁的厚度和高度（解决 解决方法.md 中图层与构件类型混淆问题）
 * @param {string} layer - 图层名，如 DS-梁、BS-非承重墙、DS-门窗
 * @param {boolean} isMm - 单位是否为毫米（bounds 最大维度 >100 视为 mm）
 * @param {{wallHeight?:number, wallThickness?:number}} defaults - 可选，覆盖默认承重墙尺寸
 * @returns {{ thickness: number, height: number }}
 */
function getWallParams(layer, isMm, defaults = {}) {
  const layerStr = String(layer || '').toUpperCase();
  if (/DS-梁|梁|BEAM/i.test(layerStr)) {
    return { height: isMm ? 500 : 0.5, thickness: isMm ? 300 : 0.3 };
  }
  if (/BS-非承重墙|非承重墙/i.test(layerStr)) {
    return { height: isMm ? 2800 : 2.8, thickness: isMm ? 120 : 0.12 };
  }
  const h = defaults.wallHeight ?? (isMm ? 3000 : 3);
  const t = defaults.wallThickness ?? (isMm ? 200 : 0.2);
  return { height: h, thickness: t };
}

function distPointToSegmentXY(px, py, a, b) {
  const ax = a.x || 0;
  const ay = a.y || 0;
  const bx = b.x || 0;
  const by = b.y || 0;
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  const qx = ax + t * vx;
  const qy = ay + t * vy;
  return Math.hypot(px - qx, py - qy);
}

/** 点是否落在任一线段墙体的「厚度条带」内（2D） */
function isPointNearAnyWallStrip(px, py, walls, isMm, wallDefaults) {
  if (!walls || !walls.length) return false;
  const extra = isMm ? 120 : 0.12;
  for (const w of walls) {
    if (isWindowWall(w) || w.skipExtrude) continue;
    if (w.sourceBlock === 'GAP_WINDOW') continue;
    const { thickness } = getWallParams(w.layer, isMm, wallDefaults);
    const half = thickness * 0.5 + extra;
    const v = w.vertices || [];
    if (v.length < 2) continue;
    const segCount = w.closed ? v.length : v.length - 1;
    for (let i = 0; i < segCount; i++) {
      const aa = v[i];
      const bb = v[(i + 1) % v.length];
      if (distPointToSegmentXY(px, py, aa, bb) <= half) return true;
    }
  }
  return false;
}

/** 沿单位方向 dir 从 center 向 ±dir 探测，返回首次碰到墙条带的距离（0 表示未碰到） */
function probeHitsAlongAxis(center, dirx, diry, walls, isMm, wallDefaults) {
  const step = isMm ? 25 : 0.025;
  const maxR = isMm ? 6000 : 6;
  let rPos = 0;
  let rNeg = 0;
  const maxSteps = Math.ceil(maxR / step);
  for (let k = 1; k <= maxSteps; k++) {
    const d = k * step;
    if (
      !rPos &&
      isPointNearAnyWallStrip(
        center.x + dirx * d,
        center.y + diry * d,
        walls,
        isMm,
        wallDefaults
      )
    ) {
      rPos = d;
    }
    if (
      !rNeg &&
      isPointNearAnyWallStrip(
        center.x - dirx * d,
        center.y - diry * d,
        walls,
        isMm,
        wallDefaults
      )
    ) {
      rNeg = d;
    }
    if (rPos && rNeg) break;
  }
  return { rPos, rNeg };
}

/**
 * 空隙门洞：在两种正交朝向中选「跨空」更短的一侧作为切割深度方向，避免门洞横着铺满整条过道
 */
function pickGapDoorAxes(center, ux0, uy0, walls, isMm, wallDefaults) {
  const n0 = Math.hypot(ux0, uy0) || 1e-9;
  const c0 = { ux: ux0 / n0, uy: uy0 / n0 };
  const c1 = { ux: -uy0 / n0, uy: ux0 / n0 };
  const score = ({ ux, uy }) => {
    const nx = -uy;
    const ny = ux;
    const d = probeHitsAlongAxis(center, nx, ny, walls, isMm, wallDefaults);
    const w = probeHitsAlongAxis(center, ux, uy, walls, isMm, wallDefaults);
    const bothD = d.rPos > 0 && d.rNeg > 0;
    const depthSpan = bothD
      ? d.rPos + d.rNeg
      : d.rPos + d.rNeg > 0
        ? Math.max(d.rPos, d.rNeg) * 2 + (isMm ? 350 : 0.35)
        : 1e9;
    const widthSpan =
      w.rPos > 0 && w.rNeg > 0
        ? w.rPos + w.rNeg
        : Math.max(w.rPos, w.rNeg, 0) * 2 || (isMm ? 4000 : 4);
    return { ux, uy, bothD, depthSpan, widthSpan };
  };
  const a = score(c0);
  const b = score(c1);
  let pick = a;
  if (a.bothD && b.bothD) {
    pick = a.depthSpan <= b.depthSpan ? a : b;
  } else if (b.bothD && !a.bothD) {
    pick = b;
  } else if (a.bothD && !b.bothD) {
    pick = a;
  } else {
    pick = a.depthSpan <= b.depthSpan ? a : b;
  }
  return { ux: pick.ux, uy: pick.uy, clearWidth: pick.widthSpan };
}

/**
 * 沿门洞法向（垂直于门宽）估算切割盒深度，带上限，单侧未命中时不扩大到整图尺度
 */
function estimateGapDepthAlongNormal(center, ux, uy, walls, isMm, wallDefaults) {
  const nx = -uy;
  const ny = ux;
  const { rPos, rNeg } = probeHitsAlongAxis(center, nx, ny, walls, isMm, wallDefaults);
  const margin = isMm ? 320 : 0.32;
  const cap = isMm ? 2800 : 2.8;
  const baseMin = Math.max(
    getWallParams('', isMm, wallDefaults).thickness * 1.35,
    isMm ? 220 : 0.22
  );
  let span;
  const tWall = getWallParams('', isMm, wallDefaults).thickness;
  if (rPos > 0 && rNeg > 0) {
    // 探测到的是墙芯条带：额外加两侧墙厚，保证贯通体伸出墙外表面，便于对两道墙依次差集
    span = rPos + rNeg + margin + 2 * tWall;
  } else {
    const one = Math.max(rPos, rNeg);
    if (one > 0) span = Math.min(one * 2.2 + margin, cap);
    else span = Math.min(isMm ? 1400 : 1.4, cap);
  }
  return Math.max(baseMin, Math.min(span, cap));
}

/**
 * 同一直线上两段墙夹门洞时，门心往往在「缝」里；沿法向探测会先穿过空档打到远处外墙，openDepth 被估成整间宽度，
 * 顶板/调试线框会与墙厚不一致。若沿门宽方向 ± 很快碰到墙带且 openDepth 明显偏大，则按墙厚回落贯通深度。
 */
function correctGapOpenDepthForCollinearSlit(
  center,
  ux,
  uy,
  openDepth,
  doorWidth,
  layer,
  walls,
  isMm,
  wallDefaults
) {
  if (!walls?.length || openDepth <= 0) return openDepth;
  const tWall = getWallParams(layer, isMm, wallDefaults).thickness;
  const along = probeHitsAlongAxis(center, ux, uy, walls, isMm, wallDefaults);
  if (!along.rPos || !along.rNeg) return openDepth;
  const alongSum = along.rPos + along.rNeg;
  const maxAlongForSlit = Math.max(doorWidth * 3.5, isMm ? 2800 : 2.8);
  // 法向探测偏大、沿门宽方向两侧很快碰到墙带，且 openDepth 相对 alongSum 过大 → 缝上门洞误判成整间进深
  const looksLikeSlit =
    openDepth > tWall * 3.5 &&
    openDepth > alongSum * 2.25 &&
    alongSum <= maxAlongForSlit;
  if (!looksLikeSlit) return openDepth;
  return Math.max(tWall * 1.225 + (isMm ? 100 : 0.1), isMm ? 200 : 0.2);
}

/** 顶部发光描边材质 */
const EDGE_MATERIAL = new THREE.LineBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.4,
  depthTest: true,
  depthWrite: false
});

/** 添加墙体网格及其顶部发光描边 */
function addWallWithEdges(group, geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  applyWallGlassSortAndDepth(mesh);
  group.add(mesh);
  try {
    const edges = new THREE.EdgesGeometry(geometry, 15);
    const line = new THREE.LineSegments(edges, EDGE_MATERIAL.clone());
    styleExtrudedWallEdgeLine(line);
    group.add(line);
  } catch (_) {
    // EdgesGeometry 可能失败，忽略
  }
}

/**
 * 将两条平行线重算为规整矩形顶点，消除梯形对角棱线导致的中间突起
 * @param {Object} a1 - 第一条线起点
 * @param {Object} a2 - 第一条线终点
 * @param {Object} b1 - 第二条线起点（已与 a1 对应）
 * @param {Object} b2 - 第二条线终点（已与 a2 对应）
 * @param {number} wallDist - 两平行线间距
 * @returns {Array<{x:number,y:number}>} 矩形四顶点 [v1,v2,v3,v4]
 */
function makeRectangularStrip(a1, a2, b1, b2, wallDist) {
  const dx = a2.x - a1.x;
  const dy = a2.y - a1.y;
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len;
  const uy = dy / len;
  const perpX = -uy;
  const perpY = ux;

  const proj = (p) => (p.x - a1.x) * ux + (p.y - a1.y) * uy;
  const t1 = 0;
  const t2 = len;
  const t3 = proj(b1);
  const t4 = proj(b2);
  const tMin = Math.min(t1, t2, t3, t4);
  const tMax = Math.max(t1, t2, t3, t4);

  const startPt = { x: a1.x + ux * tMin, y: a1.y + uy * tMin };
  const endPt = { x: a1.x + ux * tMax, y: a1.y + uy * tMax };
  const h = wallDist / 2;

  return [
    { x: startPt.x - perpX * h, y: startPt.y - perpY * h },
    { x: startPt.x + perpX * h, y: startPt.y + perpY * h },
    { x: endPt.x + perpX * h, y: endPt.y + perpY * h },
    { x: endPt.x - perpX * h, y: endPt.y - perpY * h }
  ];
}

/**
 * 将成对的平行墙线组合成墙带多边形（外轮廓），用于整体挤出
 * 仅处理 vertices.length === 2 的简单线段墙
 * @param {Array} walls
 * @returns {Array<{ vertices: Array<{x:number,y:number}>, sources: any[] }>}
 */
function buildWallStrips(walls) {
  const result = [];
  const used = new Set();

  const candidates = (walls || []).filter(
    (w) =>
      !isWindowWall(w) &&
      !w.skipExtrude &&
      w.vertices &&
      w.vertices.length === 2
  );

  const distPointToLine = (p, a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1e-9;
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len);
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    return Math.hypot(p.x - projX, p.y - projY);
  };

  const overlapAlongDir = (a1, a2, b1, b2) => {
    const dx = a2.x - a1.x;
    const dy = a2.y - a1.y;
    const len = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / len;
    const uy = dy / len;
    const proj = (p) => p.x * ux + p.y * uy;
    const aMin = Math.min(proj(a1), proj(a2));
    const aMax = Math.max(proj(a1), proj(a2));
    const bMin = Math.min(proj(b1), proj(b2));
    const bMax = Math.max(proj(b1), proj(b2));
    const inter = Math.min(aMax, bMax) - Math.max(aMin, bMin);
    return inter > len * 0.2; // 至少重叠 20% 认为是同一墙带
  };

  for (let i = 0; i < candidates.length; i++) {
    const w1 = candidates[i];
    const id1 = w1.id != null ? w1.id : i;
    if (used.has(id1)) continue;
    const [a1, a2] = w1.vertices;
    const dx1 = a2.x - a1.x;
    const dy1 = a2.y - a1.y;
    const len1 = Math.hypot(dx1, dy1);
    if (len1 < 1e-3) continue;

    let best = null;
    let bestDist = Infinity;

    for (let j = i + 1; j < candidates.length; j++) {
      const w2 = candidates[j];
      const id2 = w2.id != null ? w2.id : j;
      if (used.has(id2)) continue;
      const [b1, b2] = w2.vertices;
      const dx2 = b2.x - b1.x;
      const dy2 = b2.y - b1.y;
      const len2 = Math.hypot(dx2, dy2);
      if (len2 < 1e-3) continue;

      // 方向是否近似平行
      const dot =
        (dx1 / len1) * (dx2 / len2) + (dy1 / len1) * (dy2 / len2);
      if (Math.abs(dot) < 0.98) continue;

      // 计算 w2 相对 w1 的距离（平均端点距直线的距离）
      const d1 = distPointToLine(b1, a1, a2);
      const d2 = distPointToLine(b2, a1, a2);
      const avgDist = (d1 + d2) / 2;
      // 兼容米/毫米：墙厚约 0.02~0.3m 或 20~300mm
      if (avgDist < 0.005 || avgDist > 500) continue;

      // 沿墙方向是否有足够重叠
      if (!overlapAlongDir(a1, a2, b1, b2)) continue;

      if (avgDist < bestDist) {
        bestDist = avgDist;
        best = { w2, id2 };
      }
    }

    if (best) {
      const { w2, id2 } = best;
      used.add(id1);
      used.add(id2);

      let [b1, b2] = w2.vertices;
      // 确保两条线方向一致
      const direct1 =
        Math.hypot(a1.x - b1.x, a1.y - b1.y) +
        Math.hypot(a2.x - b2.x, a2.y - b2.y);
      const direct2 =
        Math.hypot(a1.x - b2.x, a1.y - b2.y) +
        Math.hypot(a2.x - b1.x, a2.y - b1.y);
      if (direct2 < direct1) {
        const tmp = b1;
        b1 = b2;
        b2 = tmp;
      }

      // 将墙带重算为规整矩形，避免梯形/斜边导致挤出后中间出现三角棱线突起
      const stripVertices = makeRectangularStrip(a1, a2, b1, b2, bestDist);
      result.push({
        vertices: stripVertices,
        sources: [w1, w2]
      });
    }
  }

  return result;
}

/** 两点距离 */
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * 端点链式预合并：将首尾相接、近似共线的线段合并（解决单层墙挤出碎片化）
 * 不依赖直线方程精度，仅凭端点距离 + 平行判断
 */
function chainSegmentsByEndpoints(segments, joinEps) {
  if (!segments || segments.length < 2) return segments;
  const ANGLE_EPS = 0.15;
  const parent = segments.map((_, i) => i);

  const find = (i) => {
    while (parent[i] !== i) i = parent[i];
    return i;
  };
  const union = (a, b) => {
    parent[find(a)] = find(b);
  };

  const near = (p, q) => dist(p, q) <= joinEps;
  const parallel = (segA, segB) => {
    const dx1 = segA.p2.x - segA.p1.x;
    const dy1 = segA.p2.y - segA.p1.y;
    const dx2 = segB.p2.x - segB.p1.x;
    const dy2 = segB.p2.y - segB.p1.y;
    const l1 = Math.hypot(dx1, dy1) || 1e-9;
    const l2 = Math.hypot(dx2, dy2) || 1e-9;
    const dot = Math.abs((dx1 * dx2 + dy1 * dy2) / (l1 * l2));
    return dot > 1 - ANGLE_EPS;
  };

  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      if ((segments[i].layer || '') !== (segments[j].layer || '')) continue;
      if (!parallel(segments[i], segments[j])) continue;
      const a = segments[i], b = segments[j];
      const conn =
        near(a.p1, b.p1) || near(a.p1, b.p2) ||
        near(a.p2, b.p1) || near(a.p2, b.p2);
      if (conn) union(i, j);
    }
  }

  const groups = new Map();
  segments.forEach((s, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(s);
  });

  const result = [];
  groups.forEach((group) => {
    if (group.length === 1) {
      result.push(group[0]);
      return;
    }
    const dx = group[0].p2.x - group[0].p1.x;
    const dy = group[0].p2.y - group[0].p1.y;
    const len = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / len;
    const uy = dy / len;
    const origin = { x: group[0].p1.x, y: group[0].p1.y };
    const proj = (p) => (p.x - origin.x) * ux + (p.y - origin.y) * uy;

    let minProj = Infinity, maxProj = -Infinity;
    let minPt = null, maxPt = null;
    group.forEach((s) => {
      [s.p1, s.p2].forEach((p) => {
        const pr = proj(p);
        if (pr < minProj) {
          minProj = pr;
          minPt = p;
        }
        if (pr > maxProj) {
          maxProj = pr;
          maxPt = p;
        }
      });
    });
    if (minPt && maxPt && dist(minPt, maxPt) > 1e-6) {
      result.push({
        p1: { x: minPt.x, y: minPt.y },
        p2: { x: maxPt.x, y: maxPt.y },
        layer: group[0].layer
      });
    } else {
      group.forEach((s) => result.push(s));
    }
  });
  return result;
}

/**
 * 直线方程 key：ax+by+c=0 归一化后唯一标识同一直线（解决方法.md）
 * @param {{x:number,y:number}} p1
 * @param {{x:number,y:number}} p2
 * @returns {string}
 */
function getLineEquationKey(p1, p2) {
  const a = p2.y - p1.y;
  const b = p1.x - p2.x;
  const c = p2.x * p1.y - p1.x * p2.y;
  const norm = Math.hypot(a, b) || 1e-9;
  const scale = (a < 0 || (a === 0 && b < 0)) ? -1 / norm : 1 / norm;
  return `${(a * scale).toFixed(3)},${(b * scale).toFixed(3)},${(c * scale).toFixed(3)}`;
}

/**
 * 点在直线上的投影坐标（用于沿直线排序）
 * @param {{x:number,y:number}} p - 点
 * @param {{x:number,y:number}} origin - 参考原点
 * @param {number} ux - 直线方向 x
 * @param {number} uy - 直线方向 y
 */
function projectAlongLine(p, origin, ux, uy) {
  return (p.x - origin.x) * ux + (p.y - origin.y) * uy;
}

/**
 * 合并同面墙的连续线段（解决方法.md：图层+方向角+直线方程）
 * 同一面墙的所有短线段 → 合并成一个长墙体，消除拼接感
 * @param {Array<{p1:{x,y}, p2:{x,y}, layer?:string}>} segments
 * @param {number} epsilon - 连接容差，单位与坐标一致
 * @returns {Array<{p1:{x,y}, p2:{x,y}, layer?:string}>}
 */
function mergeCollinearSegments(segments, epsilon) {
  if (!segments || segments.length === 0) return [];

  let maxDim = 0;
  segments.forEach((s) => {
    maxDim = Math.max(maxDim, dist(s.p1, s.p2));
  });
  const isMm = maxDim > 100;
  const joinEps = epsilon ?? Math.max(isMm ? 25 : 0.025, maxDim * 0.003);

  // 0. 预合并：端点相连且近似共线的线段先链式合并（解决单层墙碎片化）
  segments = chainSegmentsByEndpoints(segments, joinEps);

  // 1. 按【图层 + 直线方程】分组（同一直线唯一标识，toFixed(3) 容忍浮点误差）
  const groups = new Map();
  segments.forEach((seg) => {
    const dx = seg.p2.x - seg.p1.x;
    const dy = seg.p2.y - seg.p1.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-3) return;
    const lineKey = getLineEquationKey(seg.p1, seg.p2);
    const key = `${seg.layer || ''}_${lineKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seg);
  });

  const merged = [];
  groups.forEach((group) => {
    if (group.length === 0) return;
    const layer = group[0].layer || '';

    // 2. 沿直线排序（按投影距离）
    const first = group[0];
    const dx = first.p2.x - first.p1.x;
    const dy = first.p2.y - first.p1.y;
    const refLen = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / refLen;
    const uy = dy / refLen;
    const origin = { x: first.p1.x, y: first.p1.y };

    const sorted = [...group].sort((a, b) => {
      const projA = Math.min(
        projectAlongLine(a.p1, origin, ux, uy),
        projectAlongLine(a.p2, origin, ux, uy)
      );
      const projB = Math.min(
        projectAlongLine(b.p1, origin, ux, uy),
        projectAlongLine(b.p2, origin, ux, uy)
      );
      return projA - projB;
    });

    // 3. 合并连续线段（遇间隙则断开，避免覆盖门窗洞）
    let chainStart = { ...sorted[0].p1 };
    let chainEnd = { ...sorted[0].p2 };
    const proj0 = projectAlongLine(chainStart, origin, ux, uy);
    const proj1 = projectAlongLine(chainEnd, origin, ux, uy);
    if (proj0 > proj1) [chainStart, chainEnd] = [chainEnd, chainStart];

    for (let i = 1; i < sorted.length; i++) {
      const seg = sorted[i];
      const dEnd1 = dist(chainEnd, seg.p1);
      const dEnd2 = dist(chainEnd, seg.p2);
      const dStart1 = dist(chainStart, seg.p1);
      const dStart2 = dist(chainStart, seg.p2);
      if (dEnd1 <= joinEps || dEnd2 <= joinEps) {
        const endProj = projectAlongLine(chainEnd, origin, ux, uy);
        const p1Proj = projectAlongLine(seg.p1, origin, ux, uy);
        const p2Proj = projectAlongLine(seg.p2, origin, ux, uy);
        const farPt = p1Proj > p2Proj ? seg.p1 : seg.p2;
        const farProj = Math.max(p1Proj, p2Proj);
        if (farProj > endProj) chainEnd = { ...farPt };
      } else if (dStart1 <= joinEps || dStart2 <= joinEps) {
        const startProj = projectAlongLine(chainStart, origin, ux, uy);
        const p1Proj = projectAlongLine(seg.p1, origin, ux, uy);
        const p2Proj = projectAlongLine(seg.p2, origin, ux, uy);
        const nearPt = p1Proj < p2Proj ? seg.p1 : seg.p2;
        const nearProj = Math.min(p1Proj, p2Proj);
        if (nearProj < startProj) chainStart = { ...nearPt };
      } else {
        if (dist(chainStart, chainEnd) > 1e-6) {
          merged.push({ p1: chainStart, p2: chainEnd, layer });
        }
        chainStart = { ...seg.p1 };
        chainEnd = { ...seg.p2 };
        const pA = projectAlongLine(chainStart, origin, ux, uy);
        const pB = projectAlongLine(chainEnd, origin, ux, uy);
        if (pA > pB) [chainStart, chainEnd] = [chainEnd, chainStart];
      }
    }
    if (dist(chainStart, chainEnd) > 1e-6) {
      merged.push({ p1: chainStart, p2: chainEnd, layer });
    }
  });

  return merged;
}

/**
 * 墙角顶点吸附：吸附到最近的顶点，让墙角严丝合缝（解决方法.md 2.1）
 * @param {Array<{p1:{x,y}, p2:{x,y}, layer?:string}>} runs
 * @param {number} boundsMaxDim - 用于估算吸附容差
 * @returns {Array<{p1:{x,y}, p2:{x,y}, layer?:string}>}
 */
function snapWallCorners(runs, boundsMaxDim) {
  if (!runs || runs.length === 0) return runs;
  const isMm = boundsMaxDim > 100;
  const eps = isMm ? 5 : 0.005;

  const allPts = [];
  runs.forEach((r) => {
    allPts.push(r.p1, r.p2);
  });

  return runs.map((r) => {
    const snap = (p) => {
      let bestPoint = p;
      let minDist = Infinity;
      for (const q of allPts) {
        if (p === q) continue;
        const d = dist(p, q);
        if (d < eps && d < minDist) {
          minDist = d;
          bestPoint = q;
        }
      }
      return { ...bestPoint };
    };
    return { p1: snap(r.p1), p2: snap(r.p2), layer: r.layer };
  });
}

/**
 * 正交墙角吸附：计算横竖墙交点，吸附到交点（解决方法.md 2.2，正交户型更精准）
 * @param {Array<{p1:{x,y}, p2:{x,y}}>} runs
 * @param {number} boundsMaxDim
 * @returns {Array<{p1:{x,y}, p2:{x,y}, layer?:string}>}
 */
function snapToIntersections(runs, boundsMaxDim) {
  if (!runs || runs.length === 0) return runs;
  const isMm = boundsMaxDim > 100;
  const eps = isMm ? 5 : 0.005;

  const walls = runs.map((r) => ({ vertices: [r.p1, r.p2] }));
  const intersections = [];

  for (let i = 0; i < walls.length; i++) {
    const [a1, a2] = walls[i].vertices;
    const isH1 = Math.abs(a2.y - a1.y) < (isMm ? 1 : 0.001);

    for (let j = i + 1; j < walls.length; j++) {
      const [b1, b2] = walls[j].vertices;
      const isH2 = Math.abs(b2.y - b1.y) < (isMm ? 1 : 0.001);

      if (isH1 !== isH2) {
        const [h1, h2] = isH1 ? [a1, a2] : [b1, b2];
        const [v1, v2] = isH1 ? [b1, b2] : [a1, a2];
        const ix = v1.x;
        const iy = h1.y;

        if (
          ix >= Math.min(h1.x, h2.x) - eps &&
          ix <= Math.max(h1.x, h2.x) + eps &&
          iy >= Math.min(v1.y, v2.y) - eps &&
          iy <= Math.max(v1.y, v2.y) + eps
        ) {
          intersections.push({ x: ix, y: iy });
        }
      }
    }
  }

  if (intersections.length === 0) return runs;

  return runs.map((r) => {
    const snap = (p) => {
      let best = p;
      let minDist = Infinity;
      intersections.forEach((pt) => {
        const d = dist(p, pt);
        if (d < eps && d < minDist) {
          minDist = d;
          best = pt;
        }
      });
      return { ...best };
    };
    return { p1: snap(r.p1), p2: snap(r.p2), layer: r.layer };
  });
}

/**
 * 对顶点数组做吸附（用于墙带、闭合多边形）
 */
function snapVertices(vertices, allPoints, eps) {
  if (!vertices || vertices.length === 0) return vertices;
  return vertices.map((p) => {
    let best = p;
    let minD = eps;
    for (const q of allPoints) {
      if (p === q) continue;
      const d = dist(p, q);
      if (d < minD) {
        minD = d;
        best = q;
      }
    }
    return { ...best };
  });
}

/**
 * 线段墙体：单段挤出
 */
function createLineWallGeometry(p1, p2, thickness, height) {
  try {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const h = thickness / 2;
    const nx = -dy / len;
    const ny = dx / len;

    const shape = new THREE.Shape();
    shape.moveTo(-h * nx, -h * ny);
    shape.lineTo(h * nx, h * ny);
    shape.lineTo(dx + h * nx, dy + h * ny);
    shape.lineTo(dx - h * nx, dy - h * ny);
    shape.closePath();

    let geom = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      curveSegments: 1
    });
    geom = simplifyExtrudedGeometry(geom, 0.82);
    geom.translate(p1.x, p1.y, 0);
    geom.rotateX(-Math.PI / 2);
    return geom;
  } catch (e) {
    return null;
  }
}

/** 检测两线段是否相交（不含端点重合） */
function segmentsIntersect(a1, a2, b1, b2) {
  const ccw = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (q.x - o.x) * (p.y - o.y);
  const onSeg = (o, p, q) =>
    Math.min(o.x, p.x) <= q.x && q.x <= Math.max(o.x, p.x) &&
    Math.min(o.y, p.y) <= q.y && q.y <= Math.max(o.y, p.y);
  const o1 = ccw(a1, a2, b1), o2 = ccw(a1, a2, b2);
  const o3 = ccw(b1, b2, a1), o4 = ccw(b1, b2, a2);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (o1 === 0 && onSeg(a1, a2, b1)) return true;
  if (o2 === 0 && onSeg(a1, a2, b2)) return true;
  if (o3 === 0 && onSeg(b1, b2, a1)) return true;
  if (o4 === 0 && onSeg(b1, b2, a2)) return true;
  return false;
}

/**
 * 多边形墙体：用 Shape + ExtrudeGeometry
 * 跳过自相交多边形，避免挤出产生无效乱连
 */
function createPolygonWallGeometry(vertices, closed, height) {
  if (closed && vertices.length >= 4) {
    const n = vertices.length;
    for (let i = 0; i < n; i++) {
      const a1 = vertices[i];
      const a2 = vertices[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (j === n - 1 && i === 0) continue;
        const b1 = vertices[j];
        const b2 = vertices[(j + 1) % n];
        if (segmentsIntersect(a1, a2, b1, b2)) {
          console.warn('跳过自相交多边形');
          return null;
        }
      }
    }
  }
  const shape = new THREE.Shape();
  const first = vertices[0];
  shape.moveTo(first.x, first.y);

  for (let i = 1; i < vertices.length; i++) {
    shape.lineTo(vertices[i].x, vertices[i].y);
  }
  if (closed) {
    shape.closePath();
  }

  try {
    let geometry = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      curveSegments: 1
    });
    geometry = simplifyExtrudedGeometry(geometry, 0.78);
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  } catch (e) {
    console.warn('ExtrudeGeometry 创建失败，跳过该墙体:', e);
    return null;
  }
}
