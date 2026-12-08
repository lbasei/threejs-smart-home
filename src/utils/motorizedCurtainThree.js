/**
 * Three.js 中与 Blender 脚本一致的「垂直褶皱帘」：左右锚点缩放模拟收拢/展开。
 * closure：0 全开（褶叠在两侧），1 全闭（在中间相遇）。
 */
import * as THREE from 'three';

/**
 * @param {object} opts
 * @param {number} [opts.windowWidth=4]
 * @param {number} [opts.height=3.2]
 * @param {number} [opts.pleats=14]
 * @param {number} [opts.amplitude=0.045]
 * @param {number} [opts.segX=80]
 * @param {number} [opts.segZ=48]
 * @returns {{ group: THREE.Group, setClosure: (c:number)=>void, getAnchors: ()=>{ left:THREE.Object3D, right:THREE.Object3D } }}
 */
export function createMotorizedCurtainGroup(opts = {}) {
  const W = opts.windowWidth ?? 4;
  const H = opts.height ?? 3.2;
  const PLEATS = opts.pleats ?? 14;
  const AMP = opts.amplitude ?? 0.045;
  const segX = opts.segX ?? 80;
  const segZ = opts.segZ ?? 48;
  const hw = W / 2;

  function buildGeometry(flipRight) {
    const pos = [];
    const idx = [];
    const uvs = [];
    for (let j = 0; j <= segZ; j++) {
      const z = (H * j) / segZ;
      for (let i = 0; i <= segX; i++) {
        const t = i / segX;
        const x = flipRight ? -hw * t : hw * t;
        const y = AMP * Math.sin(2 * Math.PI * PLEATS * t);
        pos.push(x, y, z);
        uvs.push(t, j / segZ);
      }
    }
    const row = segX + 1;
    for (let j = 0; j < segZ; j++) {
      for (let i = 0; i < segX; i++) {
        const a = j * row + i;
        const b = a + 1;
        const c = b + row;
        const d = a + row;
        idx.push(a, b, d, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const fabric = new THREE.MeshPhysicalMaterial({
    color: 0xd3d3d8,
    roughness: 0.65,
    metalness: 0,
    side: THREE.DoubleSide
  });

  const group = new THREE.Group();
  group.name = 'MotorizedCurtain';

  const anchorL = new THREE.Group();
  anchorL.name = 'AnchorLeft';
  anchorL.position.set(-hw, 0, 0);
  const meshL = new THREE.Mesh(buildGeometry(false), fabric);
  meshL.name = 'CurtainLeft';
  anchorL.add(meshL);

  const anchorR = new THREE.Group();
  anchorR.name = 'AnchorRight';
  anchorR.position.set(hw, 0, 0);
  const meshR = new THREE.Mesh(buildGeometry(true), fabric);
  meshR.name = 'CurtainRight';
  anchorR.add(meshR);

  group.add(anchorL, anchorR);

  /** @type {number} */
  let closure = 0.35;

  function applyScale() {
    const s = 0.12 + closure * 0.88;
    anchorL.scale.set(s, 1, 1);
    anchorR.scale.set(s, 1, 1);
  }

  applyScale();

  return {
    group,
    setClosure(c) {
      closure = Math.max(0, Math.min(1, c));
      applyScale();
    },
    getClosure: () => closure,
    getAnchors: () => ({ left: anchorL, right: anchorR })
  };
}

/**
 * 将 UI 滑条 0–100 映射为 closure。
 * @param {number} percent0to100
 */
export function percentToClosure(percent0to100) {
  return Math.max(0, Math.min(1, percent0to100 / 100));
}
