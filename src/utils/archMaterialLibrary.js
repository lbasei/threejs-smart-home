import * as THREE from 'three';

/**
 * 程序化建筑与室内 PBR 材质库（Albedo + Normal + Roughness）
 * 面向 Three.js r170（AgX / ACES + PMREM IBL + GTAO），无外部贴图依赖，
 * 自动为缺失贴图或 UV 拉伸的建筑/家具网格补齐物理质感与世界尺度 UV。
 */

function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createPeriodicLattice(gridSize, seed) {
  const rand = createSeededRandom(seed);
  const values = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < values.length; i += 1) {
    values[i] = rand();
  }
  return values;
}

function samplePeriodicNoise(lattice, gridSize, u, v) {
  const x = ((u % 1) + 1) % 1 * gridSize;
  const y = ((v % 1) + 1) % 1 * gridSize;
  const x0 = Math.floor(x) % gridSize;
  const y0 = Math.floor(y) % gridSize;
  const x1 = (x0 + 1) % gridSize;
  const y1 = (y0 + 1) % gridSize;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const v00 = lattice[y0 * gridSize + x0];
  const v10 = lattice[y0 * gridSize + x1];
  const v01 = lattice[y1 * gridSize + x0];
  const v11 = lattice[y1 * gridSize + x1];

  const nx0 = v00 + (v10 - v00) * sx;
  const nx1 = v01 + (v11 - v01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function createTileableFbm(size, octaves, baseGrid, seed) {
  const grids = [];
  for (let o = 0; o < octaves; o += 1) {
    const g = baseGrid * Math.pow(2, o);
    grids.push({
      gridSize: g,
      lattice: createPeriodicLattice(g, seed + o * 97),
      amp: Math.pow(0.5, o),
    });
  }
  const out = new Float32Array(size * size);
  let norm = 0;
  for (let o = 0; o < grids.length; o += 1) norm += grids[o].amp;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      let sum = 0;
      for (let o = 0; o < grids.length; o += 1) {
        sum += samplePeriodicNoise(grids[o].lattice, grids[o].gridSize, u, v) * grids[o].amp;
      }
      out[y * size + x] = sum / norm;
    }
  }
  return out;
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function createCanvasTexture(canvas, { isColor = false, anisotropy = 8, repeatX = 1, repeatY = 1 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 从周期无缝高度场通过 Sobel 算子生成切线空间法线贴图
 */
function buildNormalCanvasFromHeight(heightMap, size, strength = 2.0) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const at = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightMap[wy * size + wx];
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = clampByte(((-dx * invLen) * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte(((-dy * invLen) * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte(((dz * invLen) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function buildWoodFloorTextures(anisotropy = 8) {
  const size = 512;
  const planksY = 8;
  const plankH = size / planksY;
  const rand = createSeededRandom(2026041);
  const grainFine = createTileableFbm(size, 4, 8, 101);
  const grainBroad = createTileableFbm(size, 3, 4, 211);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  // 每条木板独立色调偏移与交错拼缝
  const rowMeta = [];
  for (let row = 0; row < planksY; row += 1) {
    const splitX = Math.floor(((row * 0.37 + 0.18 + rand() * 0.14) % 1) * size);
    const segs = [0, 1].map(() => ({
      tone: (rand() - 0.5) * 26,
      warm: (rand() - 0.5) * 12,
      phase: rand() * Math.PI * 2,
      freq: 2.2 + rand() * 1.4,
      roughShift: (rand() - 0.5) * 0.08,
    }));
    rowMeta.push({ splitX, segs });
  }

  // 温润原木橡木基色（暖光下显蜂蜜木香，日景下显高级原木）
  const baseR = 166;
  const baseG = 126;
  const baseB = 89;

  for (let y = 0; y < size; y += 1) {
    const row = Math.min(planksY - 1, Math.floor(y / plankH));
    const localY = y - row * plankH;
    const distY = Math.min(localY, plankH - 1 - localY);
    const meta = rowMeta[row];

    for (let x = 0; x < size; x += 1) {
      const segIdx = x < meta.splitX ? 0 : 1;
      const seg = meta.segs[segIdx];
      const distEndA = Math.abs(x - meta.splitX);
      const distEndB = Math.min(x, size - 1 - x);
      const distX = Math.min(distEndA, distEndB);

      const nFine = grainFine[y * size + x];
      const nBroad = grainBroad[y * size + x];

      // 沿 X 方向的木纹纤维与微弱年轮波动
      const wave = Math.sin(
        (localY / plankH) * Math.PI * seg.freq * 2.5 +
          seg.phase +
          nBroad * 5.2 +
          Math.sin((x / size) * Math.PI * 2) * 0.45
      );
      const fiber = Math.sin((localY * 0.85 + nFine * 9.0) * 1.4) * 0.5 + 0.5;
      const woodVar = wave * 11 + (fiber - 0.5) * 14 + (nBroad - 0.5) * 14;

      // 板缝倒角阴影
      let groove = 1.0;
      if (distY < 2.2) groove = Math.min(groove, 0.35 + (distY / 2.2) * 0.65);
      if (distX < 1.8) groove = Math.min(groove, 0.42 + (distX / 1.8) * 0.58);

      const shade = (0.82 + 0.18 * groove) * (distY < 1.2 || distX < 1.0 ? 0.56 : 1.0);
      const r = clampByte((baseR + seg.tone + seg.warm + woodVar) * shade);
      const g = clampByte((baseG + seg.tone * 0.85 + seg.warm * 0.45 + woodVar * 0.82) * shade);
      const b = clampByte((baseB + seg.tone * 0.68 + woodVar * 0.6) * shade);

      const idx = (y * size + x) * 4;
      aImg.data[idx] = r;
      aImg.data[idx + 1] = g;
      aImg.data[idx + 2] = b;
      aImg.data[idx + 3] = 255;

      // 缎面半哑光清漆木地板：木面 0.38-0.54，缝隙 0.86
      const roughVal =
        distY < 1.5 || distX < 1.3
          ? 0.88
          : Math.max(0.32, Math.min(0.62, 0.44 + seg.roughShift + (1 - fiber) * 0.08 + (nFine - 0.5) * 0.06));
      const rb = clampByte(roughVal * 255);
      rImg.data[idx] = rb;
      rImg.data[idx + 1] = rb;
      rImg.data[idx + 2] = rb;
      rImg.data[idx + 3] = 255;

      height[y * size + x] = groove * (0.72 + fiber * 0.18 + nFine * 0.1);
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 2.4);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

function buildStoneTileTextures(anisotropy = 8) {
  const size = 512;
  const tiles = 4;
  const tileSize = size / tiles;
  const rand = createSeededRandom(2026042);
  const fbm = createTileableFbm(size, 4, 6, 307);
  const fine = createTileableFbm(size, 3, 16, 409);

  const tileOffsets = new Float32Array(tiles * tiles);
  for (let i = 0; i < tileOffsets.length; i += 1) {
    tileOffsets[i] = (rand() - 0.5) * 14;
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    const ty = Math.min(tiles - 1, Math.floor(y / tileSize));
    const ly = y - ty * tileSize;
    const dy = Math.min(ly, tileSize - 1 - ly);
    for (let x = 0; x < size; x += 1) {
      const tx = Math.min(tiles - 1, Math.floor(x / tileSize));
      const lx = x - tx * tileSize;
      const dx = Math.min(lx, tileSize - 1 - lx);
      const edgeDist = Math.min(dx, dy);

      const n = fbm[y * size + x];
      const nf = fine[y * size + x];
      const tOff = tileOffsets[ty * tiles + tx];
      const isGrout = edgeDist < 2.2;
      const bevel = edgeDist < 4.5 ? 0.55 + (edgeDist / 4.5) * 0.45 : 1.0;

      // 暖灰莱姆石/哑光岩板砖
      let r;
      let g;
      let b;
      let rough;
      let h;
      if (isGrout) {
        const gv = 114 + (nf - 0.5) * 14;
        r = clampByte(gv);
        g = clampByte(gv - 2);
        b = clampByte(gv - 6);
        rough = 0.92;
        h = 0.25;
      } else {
        const mineral = (n - 0.5) * 20 + (nf - 0.5) * 10 + tOff;
        r = clampByte((192 + mineral) * (0.94 + 0.06 * bevel));
        g = clampByte((188 + mineral * 0.96) * (0.94 + 0.06 * bevel));
        b = clampByte((180 + mineral * 0.92) * (0.94 + 0.06 * bevel));
        rough = Math.max(0.42, Math.min(0.72, 0.54 + (n - 0.5) * 0.14));
        h = 0.72 + bevel * 0.18 + n * 0.08 + nf * 0.02;
      }

      const idx = (y * size + x) * 4;
      aImg.data[idx] = r;
      aImg.data[idx + 1] = g;
      aImg.data[idx + 2] = b;
      aImg.data[idx + 3] = 255;

      const rb = clampByte(rough * 255);
      rImg.data[idx] = rb;
      rImg.data[idx + 1] = rb;
      rImg.data[idx + 2] = rb;
      rImg.data[idx + 3] = 255;
      height[y * size + x] = h;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 2.0);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

function buildPlasterWallTextures(anisotropy = 8) {
  const size = 512;
  const fbmBroad = createTileableFbm(size, 4, 6, 503);
  const fbmFine = createTileableFbm(size, 3, 24, 613);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  // 高级暖白美术馆艺术漆/微水泥：保持纯净克制，同时让斜光产生柔和颗粒明暗
  for (let i = 0; i < size * size; i += 1) {
    const nb = fbmBroad[i];
    const nf = fbmFine[i];
    const delta = (nb - 0.5) * 11 + (nf - 0.5) * 5;
    const idx = i * 4;
    aImg.data[idx] = clampByte(234 + delta);
    aImg.data[idx + 1] = clampByte(228 + delta * 0.96);
    aImg.data[idx + 2] = clampByte(219 + delta * 0.9);
    aImg.data[idx + 3] = 255;

    const rough = Math.max(0.8, Math.min(0.96, 0.88 + (nb - 0.5) * 0.08 + (nf - 0.5) * 0.04));
    const rb = clampByte(rough * 255);
    rImg.data[idx] = rb;
    rImg.data[idx + 1] = rb;
    rImg.data[idx + 2] = rb;
    rImg.data[idx + 3] = 255;

    height[i] = 0.5 + (nb - 0.5) * 0.35 + (nf - 0.5) * 0.25;
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 1.35);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

function buildFabricTextures(anisotropy = 8) {
  const size = 256;
  const fbm = createTileableFbm(size, 3, 8, 709);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const n = fbm[i];
      const warp = Math.sin((x / 2.2) * Math.PI) * 0.5 + 0.5;
      const weft = Math.sin((y / 2.2) * Math.PI) * 0.5 + 0.5;
      const checker = ((Math.floor(x / 2.2) + Math.floor(y / 2.2)) & 1) === 0;
      const weave = checker ? warp * 0.72 + weft * 0.28 : weft * 0.72 + warp * 0.28;

      const delta = (weave - 0.5) * 16 + (n - 0.5) * 14;
      const idx = i * 4;
      // 接近中性的暖米麻布底色，便于不同家具叠加 tint color
      aImg.data[idx] = clampByte(226 + delta);
      aImg.data[idx + 1] = clampByte(220 + delta * 0.96);
      aImg.data[idx + 2] = clampByte(211 + delta * 0.92);
      aImg.data[idx + 3] = 255;

      const rb = clampByte((0.88 + (1 - weave) * 0.08) * 255);
      rImg.data[idx] = rb;
      rImg.data[idx + 1] = rb;
      rImg.data[idx + 2] = rb;
      rImg.data[idx + 3] = 255;

      height[i] = 0.35 + weave * 0.5 + n * 0.15;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 1.8);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

function buildWalnutWoodTextures(anisotropy = 8) {
  const size = 256;
  const fbm = createTileableFbm(size, 4, 6, 821);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const n = fbm[i];
      const grain = Math.sin((y * 0.42 + n * 12.0) * 1.15) * 0.5 + 0.5;
      const idx = i * 4;
      aImg.data[idx] = clampByte(132 + (grain - 0.5) * 32 + (n - 0.5) * 16);
      aImg.data[idx + 1] = clampByte(96 + (grain - 0.5) * 24 + (n - 0.5) * 12);
      aImg.data[idx + 2] = clampByte(68 + (grain - 0.5) * 18 + (n - 0.5) * 8);
      aImg.data[idx + 3] = 255;

      const rb = clampByte((0.36 + (1 - grain) * 0.14) * 255);
      rImg.data[idx] = rb;
      rImg.data[idx + 1] = rb;
      rImg.data[idx + 2] = rb;
      rImg.data[idx + 3] = 255;

      height[i] = 0.4 + grain * 0.45 + n * 0.15;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 1.5);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

function buildPedestalConcreteTextures(anisotropy = 8) {
  const size = 256;
  const fbm = createTileableFbm(size, 4, 8, 919);
  const fine = createTileableFbm(size, 3, 24, 991);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let i = 0; i < size * size; i += 1) {
    const nb = fbm[i];
    const nf = fine[i];
    const d = (nb - 0.5) * 16 + (nf - 0.5) * 8;
    const idx = i * 4;
    aImg.data[idx] = clampByte(34 + d);
    aImg.data[idx + 1] = clampByte(40 + d);
    aImg.data[idx + 2] = clampByte(49 + d * 1.05);
    aImg.data[idx + 3] = 255;

    const rb = clampByte((0.84 + (nb - 0.5) * 0.1) * 255);
    rImg.data[idx] = rb;
    rImg.data[idx + 1] = rb;
    rImg.data[idx + 2] = rb;
    rImg.data[idx + 3] = 255;
    height[i] = 0.5 + (nb - 0.5) * 0.35 + (nf - 0.5) * 0.2;
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, 1.3);

  return {
    map: createCanvasTexture(albedoCanvas, { isColor: true, anisotropy }),
    normalMap: createCanvasTexture(normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: createCanvasTexture(roughCanvas, { isColor: false, anisotropy }),
  };
}

/**
 * 为缺失贴图的几何体生成世界尺度三平面盒子投影 UV，避免木地板/墙面贴图拉伸。
 */
export function applyWorldBoxUVs(mesh, tileWorldSize = 2.2) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return;
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos || pos.count === 0) return;

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const norm = geo.getAttribute('normal');
  mesh.updateWorldMatrix(true, false);
  const matrixWorld = mesh.matrixWorld;
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrixWorld);

  const uvArray = new Float32Array(pos.count * 2);
  const wp = new THREE.Vector3();
  const wn = new THREE.Vector3();
  const invTile = 1 / Math.max(0.05, tileWorldSize);

  for (let i = 0; i < pos.count; i += 1) {
    wp.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    wn.fromBufferAttribute(norm, i).applyMatrix3(normalMatrix).normalize();

    const ax = Math.abs(wn.x);
    const ay = Math.abs(wn.y);
    const az = Math.abs(wn.z);

    let u;
    let v;
    if (ay >= ax && ay >= az) {
      // 水平面（地板/桌面/墙顶）
      u = wp.x * invTile;
      v = wp.z * invTile;
    } else if (ax >= az) {
      // X 朝向墙面
      u = wp.z * invTile;
      v = wp.y * invTile;
    } else {
      // Z 朝向墙面
      u = wp.x * invTile;
      v = wp.y * invTile;
    }
    uvArray[i * 2] = u;
    uvArray[i * 2 + 1] = v;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  geo.attributes.uv.needsUpdate = true;
}

/**
 * 平滑高斯径向光池贴图（用于灯具下方的柔和地面间接光晕，零硬边）
 */
export function createSoftLightPoolTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const half = size * 0.5;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);
      const t = Math.max(0, 1 - r);
      const alpha = Math.pow(t, 2.75) * (r < 0.96 ? 1 : 0);
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 248;
      img.data[idx + 2] = 236;
      img.data[idx + 3] = clampByte(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 随昼夜氛围联动的高质感径向渐变背景贴图（含微抖动避免暗部色带）
 */
export function createStudioBackdropTexture(mood = 'night') {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const palettes = {
    night: [
      [0.0, '#040710'],
      [0.32, '#0a1223'],
      [0.64, '#14223d'],
      [0.86, '#1c2f52'],
      [1.0, '#22365c'],
    ],
    dusk: [
      [0.0, '#0f1121'],
      [0.38, '#231f3a'],
      [0.72, '#3d2f4a'],
      [1.0, '#503c55'],
    ],
    day: [
      [0.0, '#1e3046'],
      [0.42, '#3a536e'],
      [0.76, '#5c7896'],
      [1.0, '#7893b0'],
    ],
  };

  const stops = palettes[mood] || palettes.night;
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  stops.forEach(([pos, color]) => grad.addColorStop(pos, color));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // 地平线数字孪生科技光晕带
  const horizonGlow = ctx.createRadialGradient(
    size * 0.5,
    size * 0.58,
    size * 0.03,
    size * 0.5,
    size * 0.58,
    size * 0.54
  );
  if (mood === 'night') {
    horizonGlow.addColorStop(0.0, 'rgba(72, 148, 240, 0.24)');
    horizonGlow.addColorStop(0.45, 'rgba(42, 96, 178, 0.11)');
    horizonGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  } else if (mood === 'dusk') {
    horizonGlow.addColorStop(0.0, 'rgba(244, 168, 108, 0.22)');
    horizonGlow.addColorStop(0.5, 'rgba(130, 100, 170, 0.1)');
    horizonGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  } else {
    horizonGlow.addColorStop(0.0, 'rgba(196, 226, 255, 0.22)');
    horizonGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  }
  ctx.fillStyle = horizonGlow;
  ctx.fillRect(0, 0, size, size);

  // 左上角柔和建筑天光斜射光束（增强空间纵深）
  const beam = ctx.createRadialGradient(
    size * 0.16,
    size * 0.12,
    size * 0.01,
    size * 0.22,
    size * 0.22,
    size * 0.48
  );
  beam.addColorStop(0.0, mood === 'night' ? 'rgba(92, 176, 255, 0.12)' : 'rgba(255, 232, 200, 0.1)');
  beam.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, size, size);

  // 夜晚模式下在天穹上方点缀克制的微星点
  const starRand = createSeededRandom(mood === 'night' ? 771 : 991);
  if (mood === 'night') {
    for (let s = 0; s < 85; s += 1) {
      const sx = starRand() * size;
      const sy = starRand() * size * 0.46;
      const sr = 0.6 + starRand() * 1.15;
      const sa = (0.14 + starRand() * 0.38) * (1 - sy / (size * 0.5));
      ctx.fillStyle = s % 3 === 0 ? `rgba(148, 214, 255, ${sa.toFixed(3)})` : `rgba(224, 238, 255, ${sa.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 轻微抖动，消除暗部 8-bit 色带
  const img = ctx.getImageData(0, 0, size, size);
  const rand = createSeededRandom(mood === 'night' ? 11 : mood === 'dusk' ? 22 : 33);
  for (let i = 0; i < img.data.length; i += 4) {
    const jitter = (rand() - 0.5) * 1.4;
    img.data[i] = clampByte(img.data[i] + jitter);
    img.data[i + 1] = clampByte(img.data[i + 1] + jitter);
    img.data[i + 2] = clampByte(img.data[i + 2] + jitter);
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 判断材质是否真正具备自发光（排除 Blender 5.0 导出默认的 emissive=(0,0,0), emissiveIntensity=1.0 误判）
 */
export function hasRealEmission(material) {
  if (!material) return false;
  if (material.emissiveMap) return true;
  const em = material.emissive;
  if (!em) return false;
  return em.r + em.g + em.b > 0.02 && (material.emissiveIntensity || 0) > 0.05;
}

export class ArchMaterialLibrary {
  constructor(renderer) {
    const maxAniso =
      renderer && renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function'
        ? Math.min(8, renderer.capabilities.getMaxAnisotropy())
        : 4;
    this.anisotropy = maxAniso;
    this._packs = {
      woodFloor: buildWoodFloorTextures(maxAniso),
      stoneTile: buildStoneTileTextures(maxAniso),
      plasterWall: buildPlasterWallTextures(maxAniso),
      fabricWeave: buildFabricTextures(maxAniso),
      walnutWood: buildWalnutWoodTextures(maxAniso),
      pedestalConcrete: buildPedestalConcreteTextures(maxAniso),
    };
    this._materials = [];
  }

  _track(material) {
    this._materials.push(material);
    return material;
  }

  /**
   * 检测原始 GLB 材质是否由 Blender 精装美术定义（带 PBR/AO 贴图、自发光、玻璃或 Mat_ 前缀）
   */
  hasAuthoredTexture(material) {
    if (!material) return false;
    const matName = String(material.name || '');
    return Boolean(
      material.map ||
        material.normalMap ||
        material.roughnessMap ||
        material.aoMap ||
        hasRealEmission(material) ||
        material.transparent ||
        matName.startsWith('Mat_')
    );
  }

  /**
   * 保留并校准 GLB 原生精装 PBR 材质（完整保留 Cycles AO、玻璃透射、发光灯带与屏幕材质）
   */
  enhanceAuthoredMaterial(origMat, role = 'furniture') {
    const mat = origMat.clone();
    const matName = String(mat.name || '').toLowerCase();
    const isGlass = /glass|window|bottle|water|flame/.test(matName) || mat.transparent;
    const isEmissive =
      /led|glow|lamp|flame|projector|monitor|screen|backlight|water/.test(matName) ||
      hasRealEmission(mat);
    const isWallTopCap = /walltopcap/.test(matName);

    if (mat.map) {
      mat.map.colorSpace = THREE.SRGBColorSpace;
      mat.map.anisotropy = this.anisotropy;
    }
    if (mat.emissiveMap) {
      mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      mat.emissiveMap.anisotropy = this.anisotropy;
    }
    if (mat.normalMap) mat.normalMap.anisotropy = this.anisotropy;
    if (mat.roughnessMap) mat.roughnessMap.anisotropy = this.anisotropy;
    if (mat.aoMap) {
      mat.aoMap.anisotropy = this.anisotropy;
      mat.aoMapIntensity = role === 'wall' ? 0.68 : role === 'floor' ? 0.92 : 0.86;
    }

    if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
      if (isGlass) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.envMapIntensity = 1.25;
      } else if (role === 'wall') {
        if (isWallTopCap) {
          // 统一将三层建筑墙顶剖切面校准为连贯的温润浅暖灰石膏封顶，告别深黑拼接色块感
          mat.color.setHex(0xd4cfc6);
          mat.map = null;
          mat.aoMap = null;
          mat.roughnessMap = null;
          mat.normalMap = null;
          mat.roughness = 0.68;
          mat.metalness = 0.02;
          mat.envMapIntensity = 1.15;
        } else {
          if (!mat.roughnessMap) {
            mat.roughness = Math.max(0.76, mat.roughness ?? 0.86);
          }
          mat.metalness = Math.min(0.05, mat.metalness ?? 0);
          mat.envMapIntensity = 0.52;
        }
        mat.transparent = false;
        mat.opacity = 1;
        mat.depthWrite = true;
      } else if (role === 'floor') {
        const isWoodFloor = /smokedoak|oak|wood|deck|plank|walnut/.test(matName);
        if (isWallTopCap) {
          mat.color.setHex(0x2d384c);
          mat.roughness = 0.72;
          mat.metalness = 0.08;
          mat.envMapIntensity = 0.5;
        } else if (/smokedoak/.test(matName)) {
          // 修复 2F 主卧/书房与 3F 酒廊烟熏木地板贴图过暗 + clearcoat 斜角发黑的问题，保留原 Cycles 烘焙 AO
          const wp = this._packs.woodFloor;
          mat.color.setHex(0xd6bca0);
          mat.map = wp.map;
          mat.normalMap = wp.normalMap;
          mat.normalScale = new THREE.Vector2(0.32, 0.32);
          mat.roughnessMap = wp.roughnessMap;
          mat.roughness = 1.0;
          mat.metalnessMap = null;
          mat.metalness = 0.02;
          if ('clearcoat' in mat) mat.clearcoat = 0.0;
          if (mat.aoMap) mat.aoMapIntensity = 0.62;
          mat.envMapIntensity = 0.62;
        } else {
          if (isWoodFloor && 'clearcoat' in mat) {
            mat.clearcoat = 0.0;
          }
          if (isWoodFloor && mat.aoMap) {
            mat.aoMapIntensity = 0.68;
          }
          if (!mat.roughnessMap) {
            mat.roughness = Math.max(0.52, Math.min(0.78, mat.roughness ?? 0.62));
          }
          mat.envMapIntensity = isWoodFloor ? 0.65 : 0.82;
        }
      } else {
        mat.envMapIntensity = isEmissive ? 0.45 : 0.78;
      }
      mat.side = THREE.DoubleSide;
    }
    return this._track(mat);
  }

  /**
   * 实体哑光建筑墙面材质（暖白微水泥/乳胶漆）
   */
  createWallMaterial(clippingPlanes = []) {
    const p = this._packs.plasterWall;
    return this._track(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xf4efe6),
        map: p.map,
        normalMap: p.normalMap,
        normalScale: new THREE.Vector2(0.18, 0.18),
        roughnessMap: p.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.5,
        side: THREE.DoubleSide,
        transparent: false,
        opacity: 1.0,
        depthWrite: true,
        clippingPlanes,
        clipShadows: true,
      })
    );
  }

  /**
   * 建筑剖切墙顶封口材质（深炭灰哑光剖面，显著提升沙盘建筑高级感）
   */
  createWallTopCapMaterial(clippingPlanes = []) {
    return this._track(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x28303b),
        roughness: 0.86,
        metalness: 0.05,
        envMapIntensity: 0.35,
        side: THREE.DoubleSide,
        clippingPlanes,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
  }

  /**
   * 地板材质：根据房间名称自动区分温润实木地板 / 哑光石材砖
   */
  createFloorMaterial(meshName = '') {
    const lower = String(meshName).toLowerCase();
    const isWetOrUtility =
      /kitchen|bath|toilet|wc|balcony|porch|entry|厨|卫|厕|阳|玄关/.test(lower);

    if (isWetOrUtility) {
      const p = this._packs.stoneTile;
      return this._track(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(0xe4e0d8),
          map: p.map,
          normalMap: p.normalMap,
          normalScale: new THREE.Vector2(0.28, 0.28),
          roughnessMap: p.roughnessMap,
          roughness: 1.0,
          metalness: 0.02,
          envMapIntensity: 0.72,
          side: THREE.DoubleSide,
        })
      );
    }

    const p = this._packs.woodFloor;
    return this._track(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xf3e8d8),
        map: p.map,
        normalMap: p.normalMap,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughnessMap: p.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        clearcoat: 0.14,
        clearcoatRoughness: 0.42,
        envMapIntensity: 0.85,
        side: THREE.DoubleSide,
      })
    );
  }

  /**
   * 家具与室内构件按语义自动匹配差异化 PBR 材质
   */
  createFurnitureMaterial(meshName = '') {
    const lower = String(meshName).toLowerCase();

    // 智能落地扇（室内.glb 中的 GF_* 网格）：区分发光指示环、拉丝金属网罩与哑光黑曜石机身
    if (lower.startsWith('gf_')) {
      if (lower.includes('glow')) {
        return this._track(
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(0x9be7ff),
            emissive: new THREE.Color(0x6cd4ff),
            emissiveIntensity: 1.45,
            roughness: 0.25,
            metalness: 0.1,
            toneMapped: true,
          })
        );
      }
      if (/grille|wire|pole|rim|collar/.test(lower)) {
        return this._track(
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(0x4a535e),
            roughness: 0.34,
            metalness: 0.72,
            envMapIntensity: 1.0,
            side: THREE.DoubleSide,
          })
        );
      }
      return this._track(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x282e37),
          roughness: 0.44,
          metalness: 0.18,
          envMapIntensity: 0.78,
          side: THREE.DoubleSide,
        })
      );
    }

    // 电视 / 屏幕：深黑高光玻璃质感
    if (/tv|screen|monitor|display|电视|屏/.test(lower) && !/stand|cabinet|柜/.test(lower)) {
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0x11161f),
          roughness: 0.12,
          metalness: 0.15,
          clearcoat: 0.92,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.2,
          side: THREE.DoubleSide,
        })
      );
    }

    // 玻璃 / 窗户
    if (/glass|window|glaze|窗|玻璃/.test(lower)) {
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xd8ecff),
          roughness: 0.08,
          metalness: 0.05,
          transparent: true,
          opacity: 0.32,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.4,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
    }

    // 布艺沙发 / 软装 / 地毯 / 窗帘 / 床品
    if (/sofa|couch|bed|mattress|pillow|curtain|rug|carpet|chair|fabric|沙发|床|窗帘|地毯/.test(lower)) {
      const p = this._packs.fabricWeave;
      let tint = 0xd6cdc0; // 高级燕麦米灰（沙发/软装）
      let sheenCol = 0xf2e8da;
      if (/bed_main|主卧|main/.test(lower)) {
        tint = 0xe3dbd0; // 主卧暖亚麻米白
      } else if (/bed_second|次卧|second/.test(lower)) {
        tint = 0xc5ced6; // 次卧雾蓝灰棉麻
        sheenCol = 0xdde6ee;
      } else if (/sofa|沙发/.test(lower)) {
        tint = 0xc9bfb2; // 客厅暖驼灰布艺沙发
      } else if (/rug|carpet|地毯/.test(lower)) {
        tint = 0xb5aa9c;
      }
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(tint),
          map: p.map,
          normalMap: p.normalMap,
          normalScale: new THREE.Vector2(0.35, 0.35),
          roughnessMap: p.roughnessMap,
          roughness: 1.0,
          metalness: 0.0,
          sheen: 0.58,
          sheenRoughness: 0.82,
          sheenColor: new THREE.Color(sheenCol),
          envMapIntensity: 0.45,
          side: THREE.DoubleSide,
        })
      );
    }

    // 厨房台面 / 岛台 / 石材
    if (/kitchen|counter|island|marble|stone|灶|台面|厨/.test(lower)) {
      const p = this._packs.stoneTile;
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xe0dcd4),
          map: p.map,
          normalMap: p.normalMap,
          normalScale: new THREE.Vector2(0.12, 0.12),
          roughness: 0.34,
          metalness: 0.04,
          clearcoat: 0.28,
          clearcoatRoughness: 0.3,
          envMapIntensity: 0.88,
          side: THREE.DoubleSide,
        })
      );
    }

    // 卫浴陶瓷洁具
    if (/bath|toilet|sink|basin|tub|shower|马桶|浴|洗|卫/.test(lower)) {
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xf0f2f5),
          roughness: 0.16,
          metalness: 0.02,
          clearcoat: 0.78,
          clearcoatRoughness: 0.12,
          envMapIntensity: 1.0,
          side: THREE.DoubleSide,
        })
      );
    }

    // 木质家具：餐桌 / 茶几 / 书桌 / 电视柜 / 衣柜
    if (/table|desk|stand|cabinet|wardrobe|shelf|wood|door|桌|几|柜|架|门/.test(lower)) {
      const p = this._packs.walnutWood;
      const isLightOak = /desk|study|dining|书桌|餐桌/.test(lower);
      return this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(isLightOak ? 0xfff0dc : 0xe4d0bc),
          map: p.map,
          normalMap: p.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughnessMap: p.roughnessMap,
          roughness: 1.0,
          metalness: 0.03,
          clearcoat: 0.18,
          clearcoatRoughness: 0.38,
          envMapIntensity: 0.82,
          side: THREE.DoubleSide,
        })
      );
    }

    // 绿植
    if (/plant|tree|leaf|pot|绿植|植物|花/.test(lower)) {
      return this._track(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x52734b),
          roughness: 0.78,
          metalness: 0.0,
          envMapIntensity: 0.48,
          side: THREE.DoubleSide,
        })
      );
    }

    // 默认家具：高级暖沙哑光漆
    return this._track(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xd5cec3),
        roughness: 0.52,
        metalness: 0.05,
        envMapIntensity: 0.68,
        side: THREE.DoubleSide,
      })
    );
  }

  /**
   * 建筑沙盘底座（深炭灰微水泥台座，承接整屋投影）
   */
  createPedestalMaterial() {
    const p = this._packs.pedestalConcrete;
    return this._track(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xffffff),
        map: p.map,
        normalMap: p.normalMap,
        normalScale: new THREE.Vector2(0.25, 0.25),
        roughnessMap: p.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.42,
      })
    );
  }

  dispose() {
    Object.values(this._packs).forEach((pack) => {
      if (pack.map) pack.map.dispose();
      if (pack.normalMap) pack.normalMap.dispose();
      if (pack.roughnessMap) pack.roughnessMap.dispose();
    });
    this._materials.forEach((mat) => {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    });
    this._materials = [];
  }
}

export const MAX_ROOM_ZONES = 8;

const ZONE_MASK_GLSL = `
varying vec3 vZoneWorldPos;
uniform vec4 uZoneRects[${MAX_ROOM_ZONES}];
uniform float uZoneActive[${MAX_ROOM_ZONES}];
uniform int uZoneCount;
uniform float uZonePad;
uniform float uForceGlass;

float computeRoomActiveWeight(vec2 p) {
  if (uZoneCount <= 0) return 1.0;
  float maxActive = 0.0;
  float covered = 0.0;
  float soft = 0.045;
  for (int i = 0; i < ${MAX_ROOM_ZONES}; i++) {
    if (i >= uZoneCount) break;
    vec4 r = uZoneRects[i];
    float inX = smoothstep(r.x - uZonePad - soft, r.x - uZonePad + soft, p.x)
              * (1.0 - smoothstep(r.z + uZonePad - soft, r.z + uZonePad + soft, p.x));
    float inZ = smoothstep(r.y - uZonePad - soft, r.y - uZonePad + soft, p.y)
              * (1.0 - smoothstep(r.w + uZonePad - soft, r.w + uZonePad + soft, p.y));
    float cov = inX * inZ;
    covered = max(covered, cov);
    maxActive = max(maxActive, cov * uZoneActive[i]);
  }
  return mix(0.0, maxActive, covered);
}
`;

/**
 * 创建单层共享的分房间状态 Uniform（驱动活跃房间实色 vs 休眠/未选中房间磨砂玻璃质感）
 */
export function createFloorZoneUniforms() {
  return {
    uZoneRects: {
      value: Array.from({ length: MAX_ROOM_ZONES }, () => new THREE.Vector4(999, 999, 999, 999)),
    },
    uZoneActive: {
      value: new Float32Array(MAX_ROOM_ZONES).fill(1.0),
    },
    uZoneCount: { value: 0 },
    uForceWallGlass: { value: 0.0 },
    uClipY: { value: 999.0 },
    // 对齐 3D 未来家参考图：深蓝灰静谧休眠玻璃底色 + 克制冷蓝边缘微光
    uGlassTint: { value: new THREE.Color(0x1b263e) },
    uGlassRim: { value: new THREE.Color(0x789cd2) },
  };
}

/**
 * 为标准 PBR 材质注入「双通道分房间玻璃态」着色器：
 * - Pass 1 (isGlassPass = false): 仅渲染活跃/选中区域，保持 100% 原生实色与深度写入
 * - Pass 2 (isGlassPass = true): 仅渲染未选中/休眠区域，平滑过渡为深邃暗蓝灰磨砂玻璃 + 克制菲涅尔反光
 */
export function installRoomGlassShader(material, zoneUniforms, options = {}) {
  if (!material || (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial)) {
    return material;
  }
  const {
    isGlassPass = false,
    isWall = false,
    zonePad = 0.06,
    dormantAlpha = 0.34,
    rimScale = isWall ? 0.42 : 0.14,
  } = options;

  const forceGlassUniform = isWall ? zoneUniforms.uForceWallGlass : { value: 0.0 };
  const passUniform = { value: isGlassPass ? 1.0 : 0.0 };
  const padUniform = { value: zonePad };
  const alphaUniform = { value: dormantAlpha };
  const rimScaleUniform = { value: rimScale };

  if (isGlassPass) {
    material.transparent = true;
    material.depthWrite = false;
    material.side = THREE.DoubleSide;
  } else {
    material.transparent = false;
    material.depthWrite = true;
  }

  material.customProgramCacheKey = () => 'room-zone-glass-v4';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uZoneRects = zoneUniforms.uZoneRects;
    shader.uniforms.uZoneActive = zoneUniforms.uZoneActive;
    shader.uniforms.uZoneCount = zoneUniforms.uZoneCount;
    shader.uniforms.uZonePad = padUniform;
    shader.uniforms.uForceGlass = forceGlassUniform;
    shader.uniforms.uGlassPass = passUniform;
    shader.uniforms.uDormantAlpha = alphaUniform;
    shader.uniforms.uRimScale = rimScaleUniform;
    shader.uniforms.uGlassTint = zoneUniforms.uGlassTint;
    shader.uniforms.uGlassRim = zoneUniforms.uGlassRim;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vZoneWorldPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 zWorldPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          zWorldPos = instanceMatrix * zWorldPos;
        #endif
        zWorldPos = modelMatrix * zWorldPos;
        vZoneWorldPos = zWorldPos.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${ZONE_MASK_GLSL}
        uniform float uGlassPass;
        uniform float uDormantAlpha;
        uniform float uRimScale;
        uniform vec3 uGlassTint;
        uniform vec3 uGlassRim;`
      )
      .replace(
        '#include <opaque_fragment>',
        `float zActive = computeRoomActiveWeight(vZoneWorldPos.xz);
        float zVisActive = zActive * (1.0 - uForceGlass * 0.78);
        if (uGlassPass < 0.5) {
          if (zVisActive < 0.92) discard;
        } else {
          if (zVisActive >= 0.92) discard;
        }
        float zGlassMix = 1.0 - clamp(zVisActive, 0.0, 1.0);
        if (zGlassMix > 0.001) {
          vec3 zViewDir = normalize(vViewPosition);
          float zNdv = abs(dot(normalize(normal), zViewDir));
          float zFresnel = pow(1.0 - clamp(zNdv, 0.0, 1.0), 2.8);
          // 压暗休眠区亮度，仅保留微弱材质层次与斜角冷蓝玻璃反光，避免泛白过亮
          float zLum = min(0.55, dot(outgoingLight, vec3(0.299, 0.587, 0.114)));
          vec3 zFrosted = uGlassTint * (0.46 + zLum * 0.36) + uGlassRim * (zFresnel * uRimScale);
          outgoingLight = mix(outgoingLight, zFrosted, zGlassMix * 0.96);
          float zAlpha = clamp(uDormantAlpha + zFresnel * 0.24, 0.14, 0.62);
          diffuseColor.a = mix(diffuseColor.a, zAlpha, zGlassMix);
        }
        #include <opaque_fragment>`
      );
  };
  material.needsUpdate = true;
  return material;
}

/**
 * 数字孪生科技感 3D 底座与外圈空间粒子着色器材质套件（全息 CAD 网格 + 罗盘刻度环 + 扫描脉冲 + 反向遥测弧环 + 漂浮数据微粒）
 */
export function createTechStageMaterials() {
  const shared = {
    uTime: { value: 0 },
    uGridColor: { value: new THREE.Color(0x3b84dc) },
    uAccentColor: { value: new THREE.Color(0x6ee2ff) },
    uOpacityScale: { value: 1.0 },
  };

  // 1. 地面全息 CAD 蓝图网格 + 四角建筑锚框 + 72 刻度同心罗盘环 + 扩散扫描脉冲
  const floorMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    extensions: { derivatives: true },
    uniforms: {
      uTime: shared.uTime,
      uGridColor: shared.uGridColor,
      uAccentColor: shared.uAccentColor,
      uOpacityScale: shared.uOpacityScale,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform vec3 uGridColor;
      uniform vec3 uAccentColor;
      uniform float uOpacityScale;

      float gridLine(vec2 coord, float spacing, float thickness) {
        vec2 p = coord / spacing;
        vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0005));
        float line = min(g.x, g.y);
        return 1.0 - smoothstep(thickness * 0.5, thickness * 0.5 + 1.0, line);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float dist = length(p);
        float outerFade = 1.0 - smoothstep(19.0, 41.0, dist);
        if (outerFade <= 0.002) discard;

        // 建筑正下方适度收敛网格亮度，避免干扰休眠玻璃房的清晰度
        float maxBox = max(abs(p.x), abs(p.y));
        float outsideBuilding = smoothstep(6.7, 7.6, maxBox);
        float underCalm = mix(0.32, 1.0, outsideBuilding);

        // 双级 CAD 蓝图网格（小格 1.4，主格 7.0 精准对齐 14x14 建筑轮廓）
        float fineGrid = gridLine(p, 1.4, 0.75) * 0.14;
        float majorGrid = gridLine(p, 7.0, 1.15) * 0.28;

        // 主网格交叉点十字准星 (+)
        vec2 cell = abs(fract(p / 7.0 - 0.5) - 0.5) * 7.0;
        float crossH = (1.0 - smoothstep(0.04, 0.08, cell.y)) * (1.0 - smoothstep(0.36, 0.44, cell.x));
        float crossV = (1.0 - smoothstep(0.04, 0.08, cell.x)) * (1.0 - smoothstep(0.36, 0.44, cell.y));
        float crossTick = max(crossH, crossV) * 0.48 * outsideBuilding;

        // 围绕 14x14 建筑四角的高精 L 形定位角标
        vec2 ap = abs(p);
        float cornerArmX = (1.0 - smoothstep(0.045, 0.095, abs(ap.y - 7.45)))
                         * smoothstep(5.6, 5.75, ap.x) * (1.0 - smoothstep(7.45, 7.56, ap.x));
        float cornerArmZ = (1.0 - smoothstep(0.045, 0.095, abs(ap.x - 7.45)))
                         * smoothstep(5.6, 5.75, ap.y) * (1.0 - smoothstep(7.45, 7.56, ap.y));
        float brackets = max(cornerArmX, cornerArmZ) * 0.85;

        // 3 道同心数字孪生校准环 + 72 刻度方位罗盘
        float ring1 = (1.0 - smoothstep(0.03, 0.085, abs(dist - 11.4))) * 0.36;
        float ring2 = (1.0 - smoothstep(0.04, 0.10, abs(dist - 15.8))) * 0.44;
        float ring3 = (1.0 - smoothstep(0.03, 0.09, abs(dist - 22.8))) * 0.22;

        float angle = atan(p.y, p.x);
        float tickStep = abs(fract((angle / 6.2831853) * 72.0) - 0.5);
        float majorStep = abs(fract((angle / 6.2831853) * 12.0) - 0.5);
        float isMinorTick = 1.0 - smoothstep(0.08, 0.14, tickStep);
        float isMajorTick = 1.0 - smoothstep(0.02, 0.045, majorStep);
        float minorBand = smoothstep(15.2, 15.32, dist) * (1.0 - smoothstep(15.72, 15.82, dist));
        float majorBand = smoothstep(14.85, 14.98, dist) * (1.0 - smoothstep(15.78, 15.88, dist));
        float compassTicks = max(isMinorTick * minorBand * 0.32, isMajorTick * majorBand * 0.62);

        // 柔和向外扩散的科技扫描脉冲波
        float pulseR = mod(uTime * 3.2, 29.0) + 6.5;
        float pulseBand = exp(-pow((dist - pulseR) * 0.62, 2.0)) * smoothstep(35.0, 12.0, pulseR);
        float pulseGlow = pulseBand * (0.12 + (fineGrid + majorGrid + compassTicks) * 1.9) * outsideBuilding;

        // 建筑外围柔和青蓝舞台光晕
        float stageAura = exp(-pow((dist - 10.2) * 0.12, 2.0)) * 0.085 * outsideBuilding;

        float basePattern = (fineGrid + majorGrid) * underCalm + ring1 + ring2 + ring3 + compassTicks;
        float accentPattern = brackets + crossTick + pulseGlow;

        vec3 col = uGridColor * (basePattern * 1.15 + stageAura * 1.8)
                 + uAccentColor * (accentPattern * 1.25 + ring2 * 0.35);
        float alpha = clamp((basePattern + accentPattern + stageAura) * outerFade * uOpacityScale, 0.0, 0.85);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  // 2. 慢速反向旋转的精密工程遥测弧环
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: shared.uTime,
      uAccentColor: shared.uAccentColor,
      uGridColor: shared.uGridColor,
      uOpacityScale: shared.uOpacityScale,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform vec3 uAccentColor;
      uniform vec3 uGridColor;
      uniform float uOpacityScale;

      void main() {
        vec2 p = vWorldPos.xz;
        float r = length(p);
        float ang = atan(p.y, p.x);

        // 内弧环（顺时针缓慢漂移）
        float a1 = ang + uTime * 0.055;
        float seg1 = smoothstep(0.18, 0.24, sin(a1 * 3.0)) * (1.0 - smoothstep(0.035, 0.09, abs(r - 12.7)));

        // 外虚线弧环（逆时针缓慢漂移）
        float a2 = ang - uTime * 0.035;
        float dash2 = smoothstep(0.0, 0.12, sin(a2 * 24.0)) * smoothstep(-0.15, 0.05, sin(a2 * 2.0 + 0.8));
        float seg2 = dash2 * (1.0 - smoothstep(0.03, 0.085, abs(r - 17.6)));

        float alpha = (seg1 * 0.34 + seg2 * 0.26) * uOpacityScale;
        if (alpha < 0.005) discard;
        vec3 col = mix(uGridColor, uAccentColor, seg1 > seg2 ? 0.78 : 0.45);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  // 3. 外圈 3D 悬浮微光数据微粒
  const particlesMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: shared.uTime,
      uAccentColor: shared.uAccentColor,
      uGridColor: shared.uGridColor,
      uOpacityScale: shared.uOpacityScale,
    },
    vertexShader: `
      attribute float aSeed;
      attribute float aSize;
      varying float vAlpha;
      varying float vMix;
      uniform float uTime;

      void main() {
        vec3 pos = position;
        float cycle = mod(pos.y + uTime * (0.22 + aSeed * 0.26), 16.0);
        pos.y = cycle;
        pos.x += sin(uTime * 0.35 + aSeed * 6.2831) * 0.35;
        pos.z += cos(uTime * 0.3 + aSeed * 6.2831) * 0.35;

        float fadeY = smoothstep(0.0, 2.4, cycle) * (1.0 - smoothstep(12.2, 16.0, cycle));
        float twinkle = 0.55 + 0.45 * sin(uTime * (1.3 + aSeed * 1.8) + aSeed * 19.0);
        vAlpha = fadeY * twinkle * 0.52;
        vMix = fract(aSeed * 3.7);

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * (280.0 / max(8.0, -mv.z)), 2.0, 9.0);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying float vMix;
      uniform vec3 uAccentColor;
      uniform vec3 uGridColor;
      uniform float uOpacityScale;

      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float soft = smoothstep(0.5, 0.06, d);
        float alpha = soft * vAlpha * uOpacityScale;
        if (alpha < 0.005) discard;
        vec3 col = mix(uGridColor, uAccentColor, vMix);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  return { shared, floorMat, ringMat, particlesMat };
}

/**
 * 玻璃态建筑墙体边缘轮廓线材质（仅在休眠/玻璃态墙体上显现克制的冷蓝玻璃棱线，活跃实色墙体零线框）
 */
export function createGlassEdgeMaterial(zoneUniforms) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uZoneRects: zoneUniforms.uZoneRects,
      uZoneActive: zoneUniforms.uZoneActive,
      uZoneCount: zoneUniforms.uZoneCount,
      uZonePad: { value: 0.14 },
      uForceGlass: zoneUniforms.uForceWallGlass,
      uClipY: zoneUniforms.uClipY,
      uEdgeColor: zoneUniforms.uGlassRim,
    },
    vertexShader: `
      varying vec3 vZoneWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vZoneWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      ${ZONE_MASK_GLSL}
      uniform float uClipY;
      uniform vec3 uEdgeColor;
      void main() {
        if (vZoneWorldPos.y > uClipY) discard;
        float zActive = computeRoomActiveWeight(vZoneWorldPos.xz);
        float zVisActive = zActive * (1.0 - uForceGlass * 0.78);
        float glassMix = 1.0 - clamp(zVisActive, 0.0, 1.0);
        float alpha = smoothstep(0.18, 0.92, glassMix) * 0.34;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uEdgeColor, alpha);
      }
    `,
  });
}
