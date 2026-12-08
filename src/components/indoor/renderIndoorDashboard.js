import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { DRACO_DECODER_URL } from '../../config/dracoDecoderPath.js';
import {
  ArchMaterialLibrary,
  applyWorldBoxUVs,
  createSoftLightPoolTexture,
  createStudioBackdropTexture,
  createTechStageMaterials,
  hasRealEmission,
  MAX_ROOM_ZONES,
  createFloorZoneUniforms,
  installRoomGlassShader,
  createGlassEdgeMaterial,
} from '../../utils/archMaterialLibrary.js';
import {
  FLOOR_LEVELS,
  FLOOR_MAP,
  ALL_ROOMS,
  ROOM_MAP,
  ALL_DEVICES,
  DEVICE_MAP,
} from './multiFloorConfig.js';

const ASSET_BASE = process.env.BASE_URL || './';
const GLB_PATH_PRIMARY = `${ASSET_BASE}room/室内.glb`;
const GLB_PATH_FALLBACK = `${ASSET_BASE}room/indoor.glb`;
const ENV_EXR_PATH = `${ASSET_BASE}studio_country_hall_4k.exr`;

/** 共享建筑归一化参数：三层模型均为 11.0m x 11.0m (带底座 11.24m)，映射到 14 世界单位对齐叠层 */
const BUILDING_NORM_SCALE = 14 / 11.24;
const FLOOR_STACK_STEP = 2.98 * BUILDING_NORM_SCALE;
const FLOOR_EXPLODED_STEP = 5.25 * BUILDING_NORM_SCALE;

/** 氛围模式预设（首屏默认 night 夜晚温馨氛围） */
const LIGHTING_MOODS = {
  night: {
    key: 'night',
    label: '夜晚',
    ambientColor: 0x1c2f4f,
    ambientIntensity: 0.1,
    hemiSky: 0x315285,
    hemiGround: 0x12151e,
    hemiIntensity: 0.26,
    keyColor: 0x8bb6fa,
    keyIntensity: 0.72,
    keyPos: [-13, 20, 15],
    rimColor: 0x4d7cc2,
    rimIntensity: 0.28,
    rimPos: [16, 11, -14],
    envIntensity: 0.22,
    exposure: 1.06,
    bloomStrength: 0.3,
    bloomRadius: 0.38,
    bloomThreshold: 1.06,
    gtaoIntensity: 0.68,
    roomLightScale: 1.0,
    poolOpacityScale: 0.9,
    shadowPlaneOpacity: 0.48,
    plinthTrimColor: 0x3b4859,
  },
  dusk: {
    key: 'dusk',
    label: '黄昏',
    ambientColor: 0x3d2e3a,
    ambientIntensity: 0.14,
    hemiSky: 0xf4a874,
    hemiGround: 0x222940,
    hemiIntensity: 0.44,
    keyColor: 0xff9e5e,
    keyIntensity: 2.55,
    keyPos: [19, 10.5, 12],
    rimColor: 0x6f9cd9,
    rimIntensity: 0.48,
    rimPos: [-14, 12, -10],
    envIntensity: 0.44,
    exposure: 1.02,
    bloomStrength: 0.2,
    bloomRadius: 0.34,
    bloomThreshold: 1.16,
    gtaoIntensity: 0.62,
    roomLightScale: 0.82,
    poolOpacityScale: 0.68,
    shadowPlaneOpacity: 0.4,
    plinthTrimColor: 0x4e4a52,
  },
  day: {
    key: 'day',
    label: '白天',
    ambientColor: 0xdbe8f5,
    ambientIntensity: 0.22,
    hemiSky: 0xd8ecff,
    hemiGround: 0x8a7c6c,
    hemiIntensity: 0.7,
    keyColor: 0xfff3de,
    keyIntensity: 3.05,
    keyPos: [13, 22, 11],
    rimColor: 0xa8cbf0,
    rimIntensity: 0.56,
    rimPos: [-13, 11, -12],
    envIntensity: 0.72,
    exposure: 1.05,
    bloomStrength: 0.12,
    bloomRadius: 0.3,
    bloomThreshold: 1.32,
    gtaoIntensity: 0.56,
    roomLightScale: 0.42,
    poolOpacityScale: 0.3,
    shadowPlaneOpacity: 0.34,
    plinthTrimColor: 0x5c6978,
  },
};

const WALL_MODES = [
  { key: 'solid', label: '实体墙' },
  { key: 'half', label: '半墙剖切' },
  { key: 'translucent', label: '半透视图' },
];

const COLOR_TEMP_PRESETS = [
  { key: 'warm2700', label: '2700K 暖橘', hex: 0xffb970 },
  { key: 'warm3200', label: '3200K 暖金', hex: 0xffd088 },
  { key: 'neutral4000', label: '4000K 自然', hex: 0xffe8c6 },
  { key: 'cool5500', label: '5500K 洁白', hex: 0xe6f2ff },
];

const TAB_HIGHLIGHT_MAP = ALL_ROOMS.reduce((map, r) => {
  map[r.key] = r.anchors;
  return map;
}, { all: [] });

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function isFloorMeshName(name) {
  if (!name) return false;
  const n = String(name);
  return /(?:^|_)Floor_|^floor_|地板|地面/i.test(n);
}

function isWallMeshName(name) {
  if (!name) return false;
  const n = String(name);
  if (isFloorMeshName(n)) return false;
  return /(?:^|_)Walls?_|^Wall\.|Walls_Union|Huxing_Walls|墙/i.test(n);
}

function isLabelMeshName(name) {
  if (!name) return false;
  return /(?:^|_)Label_/.test(String(name));
}

function isOverlayHelperObject(obj) {
  if (!obj) return false;
  return Boolean(obj.userData && (obj.userData.__indoorOverlay || obj.userData.__skipAO));
}

/**
 * 识别智能家居设备本体（即使所在房间休眠变玻璃，智能家电仍保持清晰可见，贴合参考图表现）
 */
function isSmartDeviceMesh(meshName, floorCfg) {
  if (!meshName) return false;
  const n = String(meshName);
  if (/^(Equip_|AP_|AirPurifier_|GF_|Furn_Laundry|Furn_TV_Screen|Furn_FloorLamp|Curtain_|F2_Dev_|F3_Dev_)/i.test(n)) {
    return true;
  }
  if (floorCfg && Array.isArray(floorCfg.devices)) {
    return floorCfg.devices.some(
      (d) => Array.isArray(d.matchNames) && d.matchNames.some((p) => n === p || n.startsWith(p))
    );
  }
  return false;
}

/**
 * 计算单个房间在楼层 wrapper 本地坐标系下的 XZ 矩形范围（用于精准分房间实色/玻璃态着色与点击拾取）
 */
function computeRoomZoneRect(floorEntry, roomCfg) {
  if (!floorEntry || !floorEntry.wrapper || !floorEntry.model || !roomCfg) return null;
  floorEntry.wrapper.updateMatrixWorld(true);
  const invWrapper = floorEntry.wrapper.matrixWorld.clone().invert();
  const names =
    Array.isArray(roomCfg.zoneMeshes) && roomCfg.zoneMeshes.length
      ? roomCfg.zoneMeshes
      : roomCfg.anchors;

  const box = new THREE.Box3();
  let has = false;
  names.forEach((nm) => {
    const obj = findObjectByNameOrPrefix(floorEntry.model, nm);
    if (!obj) return;
    const ob = new THREE.Box3().setFromObject(obj);
    if (ob.isEmpty()) return;
    box.union(ob);
    has = true;
  });
  if (!has) return null;

  const minL = box.min.clone().applyMatrix4(invWrapper);
  const maxL = box.max.clone().applyMatrix4(invWrapper);
  let minX = Math.min(minL.x, maxL.x);
  let maxX = Math.max(minL.x, maxL.x);
  const minZ = Math.min(minL.z, maxL.z);
  const maxZ = Math.max(minL.z, maxL.z);

  if (Array.isArray(roomCfg.zoneSplitX) && roomCfg.zoneSplitX.length === 2) {
    const spanX = maxX - minX;
    const nextMin = minX + spanX * roomCfg.zoneSplitX[0];
    const nextMax = minX + spanX * roomCfg.zoneSplitX[1];
    minX = nextMin;
    maxX = nextMax;
  }
  return new THREE.Vector4(minX, minZ, maxX, maxZ);
}

function ensureMeshesVertexNormals(root) {
  root.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const g = child.geometry;
    if (!g.isBufferGeometry || typeof g.computeVertexNormals !== 'function') return;
    const attr = g.getAttribute('normal');
    if (!attr || attr.count === 0) {
      g.computeVertexNormals();
    }
  });
}

function findObjectByNameOrPrefix(root, name) {
  if (!root || !name) return null;
  const exact = root.getObjectByName(name);
  if (exact) return exact;
  let found = null;
  root.traverse((c) => {
    if (!found && c.name && c.name.startsWith(name)) found = c;
  });
  return found;
}

function getRoomWrapperCenter(floorEntry, roomCfg) {
  if (!floorEntry || !floorEntry.wrapper || !floorEntry.model || !roomCfg) return null;
  floorEntry.wrapper.updateMatrixWorld(true);
  const invWrapper = floorEntry.wrapper.matrixWorld.clone().invert();

  // 优先取精确房间中心 Label_* 节点，转换至 wrapper 本地坐标系（已含归一化缩放与居中偏移）
  const labelName = roomCfg.anchors.find((n) => isLabelMeshName(n));
  if (labelName) {
    const lo = findObjectByNameOrPrefix(floorEntry.model, labelName);
    if (lo) {
      const lb = new THREE.Box3().setFromObject(lo);
      if (!lb.isEmpty()) {
        return lb.getCenter(new THREE.Vector3()).applyMatrix4(invWrapper);
      }
    }
  }

  const box = new THREE.Box3();
  let has = false;
  roomCfg.anchors.forEach((nm) => {
    const obj = findObjectByNameOrPrefix(floorEntry.model, nm);
    if (!obj || (obj.scale && obj.scale.lengthSq() < 1e-6)) return;
    const ob = new THREE.Box3().setFromObject(obj);
    if (ob.isEmpty()) return;
    box.union(ob);
    has = true;
  });
  return has ? box.getCenter(new THREE.Vector3()).applyMatrix4(invWrapper) : null;
}

function getRoomWorldBox(floorEntry, roomCfg) {
  if (!floorEntry || !floorEntry.model || !roomCfg) return null;
  floorEntry.wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3();
  let has = false;
  roomCfg.anchors.forEach((nm) => {
    const obj = findObjectByNameOrPrefix(floorEntry.model, nm);
    if (!obj || (obj.scale && obj.scale.lengthSq() < 1e-6)) return;
    const ob = new THREE.Box3().setFromObject(obj);
    if (ob.isEmpty()) return;
    box.union(ob);
    has = true;
  });
  return has ? box : null;
}

function createWallTopCapMesh(wallMesh, capMaterial) {
  if (!wallMesh || !wallMesh.geometry) return null;
  const geo = wallMesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos || pos.count < 3) return null;
  geo.computeBoundingBox();
  const bbox = geo.boundingBox;
  if (!bbox) return null;
  const wallH = Math.max(1e-4, bbox.max.y - bbox.min.y);
  const yCutoff = bbox.max.y - wallH * 0.015;
  const raise = Math.min(0.008, wallH * 0.003);

  const index = geo.getIndex();
  const topFaces = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  const pushTri = (ia, ib, ic) => {
    a.set(pos.getX(ia), pos.getY(ia), pos.getZ(ia));
    b.set(pos.getX(ib), pos.getY(ib), pos.getZ(ib));
    c.set(pos.getX(ic), pos.getY(ic), pos.getZ(ic));
    if (a.y < yCutoff || b.y < yCutoff || c.y < yCutoff) return;
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();
    if (n.y < 0.85) return;
    topFaces.push(a.x, a.y + raise, a.z, b.x, b.y + raise, b.z, c.x, c.y + raise, c.z);
  };

  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      pushTri(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      pushTri(i, i + 1, i + 2);
    }
  }
  if (!topFaces.length) return null;
  const topCapGeo = new THREE.BufferGeometry();
  topCapGeo.setAttribute('position', new THREE.Float32BufferAttribute(topFaces, 3));
  topCapGeo.computeVertexNormals();
  const cap = new THREE.Mesh(topCapGeo, capMaterial);
  cap.name = `${wallMesh.name}_arch_top_cap`;
  cap.castShadow = false;
  cap.receiveShadow = true;
  cap.userData.__indoorOverlay = true;
  return cap;
}

/**
 * 保证窗帘网格围绕其起始端点缩放开合（兼容 1F 世界坐标窗帘与 2F/3F 端点原点窗帘）
 */
function ensureEdgePivotForCurtain(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry || mesh.userData.__curtainPivoted) return;
  const geo = mesh.geometry;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return;
  const sx = bb.max.x - bb.min.x;
  const sz = bb.max.z - bb.min.z;
  const axis = sx >= sz ? 'x' : 'z';
  const minVal = axis === 'x' ? bb.min.x : bb.min.z;
  const maxVal = axis === 'x' ? bb.max.x : bb.max.z;
  // 若本地原点远离端边（如 1F 烘焙坐标），将几何体平移回端边原点并补偿 mesh.position
  if (Math.abs(minVal) > 0.15 && Math.abs(maxVal) > 0.15) {
    const cloned = geo.clone();
    if (axis === 'x') {
      cloned.translate(-minVal, 0, 0);
      mesh.position.x += minVal * mesh.scale.x;
    } else {
      cloned.translate(0, 0, -minVal);
      mesh.position.z += minVal * mesh.scale.z;
    }
    mesh.geometry = cloned;
  }
  mesh.userData.__curtainPivoted = true;
  mesh.userData.__curtainAxis = axis;
  mesh.userData.__curtainBaseScale = mesh.scale[axis] || 1;
}

/**
 * 将垂直伸缩网格（电动幕布顶边收起 / 壁炉火焰底边跃动）的本地原点对齐到顶部或底部
 */
function ensureVerticalPivot(mesh, anchor = 'min') {
  if (!mesh || !mesh.isMesh || !mesh.geometry || mesh.userData.__vPivotDone) return;
  const geo = mesh.geometry;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return;
  const refY = anchor === 'max' ? bb.max.y : bb.min.y;
  if (Math.abs(refY) > 0.02) {
    const cloned = geo.clone();
    cloned.translate(0, -refY, 0);
    mesh.position.y += refY * (mesh.scale.y || 1);
    mesh.geometry = cloned;
  }
  mesh.userData.__vPivotDone = true;
  mesh.userData.__vBaseScaleY = mesh.scale.y || 1;
}

export default class IndoorDashboardRenderer {
  constructor(selector, options = {}) {
    this.container = document.querySelector(selector);
    this.scene = null;
    this.camera = null;
    this._perspCamera = null;
    this._orthoCamera = null;
    this._cameraMode = 'perspective';
    this._mood = 'night';
    this._wallMode = 'solid';
    this._showLabels = true;

    // 默认首屏先聚焦 2F（二层全新精装差异化套房），可一键切换 1F / 2F / 3F / 全栋
    this._activeFloor = options.initialFloor || 'f2';
    this._explodedView = false;
    this._activeTab = 'all';

    this.renderer = null;
    this.composer = null;
    this.renderPass = null;
    this.gtaoPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.labelRenderer = null;
    this.controls = null;
    this._materialLib = null;

    this._ambientLight = null;
    this._hemiLight = null;
    this._sun = null;
    this._rimLight = null;
    this._spotPool = [];
    this._pointPool = [];
    this._skipAOObjects = [];
    this._lastNormalClipOn = false;

    this._buildingGroup = null;
    this._pedestalGroup = null;
    this._techStage = null;
    this._plinthTrimMat = null;
    this._shadowGroundMat = null;
    this._wallClipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
    this._lightPoolTex = null;
    this._backdropTextures = {};

    /** 每层运行时结构：{ config, wrapper, model, lightsGroup, wallMaterials, wallTopCaps, floorTopY, wallMinY, wallMaxY, targetY, currentY, roomRigs, deviceRigs } */
    this._floors = {};
    this._roomRigs = {};
    this._deviceRigs = {};

    this._roomBrightness = ALL_ROOMS.reduce((st, r) => {
      st[r.key] = r.defaultBrightness;
      return st;
    }, {});
    this._roomColors = ALL_ROOMS.reduce((st, r) => {
      st[r.key] = r.colorHex;
      return st;
    }, {});
    this._lastNonZeroBrightness = ALL_ROOMS.reduce((st, r) => {
      st[r.key] = r.defaultBrightness > 0.05 ? r.defaultBrightness : 0.75;
      return st;
    }, {});
    this._deviceStates = ALL_DEVICES.reduce((st, d) => {
      st[d.key] = Boolean(d.defaultOn);
      return st;
    }, {});

    this._moodState = this._cloneMoodNumbers(LIGHTING_MOODS.night);
    this._moodTarget = this._cloneMoodNumbers(LIGHTING_MOODS.night);

    this._orthoHalfY = 9.0;
    this._animationId = null;
    this._lastFrameTime = 0;
    this._elapsedSec = 0;
    this._onResize = null;
    this._cameraTween = null;
    this._raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this.modelProgressCallback = () => {};
    this.onRoomChange = null;
    this.onLightChange = null;
    this.onDeviceChange = null;
    this.onFloorChange = null;
    this.onMoodChange = null;
  }

  _cloneMoodNumbers(preset) {
    return {
      ambientColor: new THREE.Color(preset.ambientColor),
      ambientIntensity: preset.ambientIntensity,
      hemiSky: new THREE.Color(preset.hemiSky),
      hemiGround: new THREE.Color(preset.hemiGround),
      hemiIntensity: preset.hemiIntensity,
      keyColor: new THREE.Color(preset.keyColor),
      keyIntensity: preset.keyIntensity,
      keyPos: new THREE.Vector3(...preset.keyPos),
      rimColor: new THREE.Color(preset.rimColor),
      rimIntensity: preset.rimIntensity,
      rimPos: new THREE.Vector3(...preset.rimPos),
      envIntensity: preset.envIntensity,
      exposure: preset.exposure,
      bloomStrength: preset.bloomStrength,
      bloomRadius: preset.bloomRadius,
      bloomThreshold: preset.bloomThreshold,
      gtaoIntensity: preset.gtaoIntensity,
      roomLightScale: preset.roomLightScale,
      poolOpacityScale: preset.poolOpacityScale,
      shadowPlaneOpacity: preset.shadowPlaneOpacity,
      plinthTrimColor: new THREE.Color(preset.plinthTrimColor),
    };
  }

  _disposeSceneEnvironment() {
    if (this.scene && this.scene.environment) {
      this.scene.environment.dispose();
      this.scene.environment = null;
    }
  }

  _applyRoomEnvironmentPMREM() {
    if (!this.scene || !this.renderer) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this._disposeSceneEnvironment();
    this.scene.environment = pmrem.fromScene(roomEnv, 0).texture;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = this._moodState.envIntensity;
    }
    pmrem.dispose();
    roomEnv.dispose();
  }

  _tryLoadExrEnvironment() {
    if (!this.scene || !this.renderer) return;
    const exrLoader = new EXRLoader();
    exrLoader.load(
      ENV_EXR_PATH,
      (texture) => {
        if (!this.scene || !this.renderer) {
          texture.dispose();
          return;
        }
        texture.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        pmrem.compileEquirectangularShader();
        const envMap = pmrem.fromEquirectangular(texture).texture;
        this._disposeSceneEnvironment();
        this.scene.environment = envMap;
        if ('environmentIntensity' in this.scene) {
          this.scene.environmentIntensity = this._moodState.envIntensity;
        }
        texture.dispose();
        pmrem.dispose();
      },
      undefined,
      () => {
        if (this.scene && this.renderer && !this.scene.environment) {
          this._applyRoomEnvironmentPMREM();
        }
      }
    );
  }

  _getBackdropTexture(moodKey) {
    if (!this._backdropTextures[moodKey]) {
      this._backdropTextures[moodKey] = createStudioBackdropTexture(moodKey);
    }
    return this._backdropTextures[moodKey];
  }

  _buildPostProcessing(w, h) {
    const pr = Math.min(window.devicePixelRatio || 1, 1.5);
    const isWebGL2 = Boolean(this.renderer.capabilities && this.renderer.capabilities.isWebGL2);
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: isWebGL2 ? 4 : 0,
    });
    rt.texture.name = 'IndoorDashboard.MSAA';

    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.gtaoPass = new GTAOPass(this.scene, this.camera, w, h);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = this._moodState.gtaoIntensity;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.75,
      thickness: 1.0,
      distanceFallOff: 1.0,
      scale: 1.12,
      samples: 10,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2.5,
      normalPhi: 3.5,
      radius: 4,
      radiusExponent: 2,
      rings: 2,
      samples: 8,
    });

    const baseOverrideVisibility = this.gtaoPass.overrideVisibility.bind(this.gtaoPass);
    this.gtaoPass.overrideVisibility = () => {
      baseOverrideVisibility();
      for (let i = 0; i < this._skipAOObjects.length; i += 1) {
        this._skipAOObjects[i].visible = false;
      }
    };
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      this._moodState.bloomStrength,
      this._moodState.bloomRadius,
      this._moodState.bloomThreshold
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  _buildGlobalLights() {
    const m = this._moodState;

    this._ambientLight = new THREE.AmbientLight(m.ambientColor, m.ambientIntensity);
    this.scene.add(this._ambientLight);

    this._hemiLight = new THREE.HemisphereLight(m.hemiSky, m.hemiGround, m.hemiIntensity);
    this._hemiLight.position.set(0, 26, 0);
    this.scene.add(this._hemiLight);

    this._sun = new THREE.DirectionalLight(m.keyColor, m.keyIntensity);
    this._sun.position.copy(m.keyPos);
    this._sun.castShadow = true;
    this._sun.shadow.mapSize.set(2048, 2048);
    this._sun.shadow.camera.near = 1;
    this._sun.shadow.camera.far = 75;
    this._sun.shadow.bias = -0.00035;
    this._sun.shadow.normalBias = 0.032;
    this._sun.name = 'KeyDir_Main';
    this.scene.add(this._sun);
    this.scene.add(this._sun.target);

    this._rimLight = new THREE.DirectionalLight(m.rimColor, m.rimIntensity);
    this._rimLight.position.copy(m.rimPos);
    this._rimLight.castShadow = false;
    this._rimLight.name = 'RimDir_Fill';
    this.scene.add(this._rimLight);

    // 固定容量全局光源池（常驻场景且永远 visible=true，切层/开关灯绝不改变活跃光源数，彻底消除 GLSL 重编译卡顿）
    this._spotPool = [];
    for (let i = 0; i < 8; i += 1) {
      const spot = new THREE.SpotLight(0xffcb80, 0, 11.5, Math.PI * 0.48, 0.9, 2.0);
      spot.position.set(0, 3.2, 0);
      spot.target.position.set(0, 0, 0);
      spot.castShadow = i < 3;
      if (spot.castShadow) {
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.camera.near = 0.3;
        spot.shadow.camera.far = 11.5;
        spot.shadow.bias = -0.0012;
        spot.shadow.normalBias = 0.032;
      }
      spot.name = `PoolSpot_${i}`;
      this.scene.add(spot);
      this.scene.add(spot.target);
      this._spotPool.push(spot);
    }

    this._pointPool = [];
    for (let i = 0; i < 10; i += 1) {
      const pt = new THREE.PointLight(0xffcb80, 0, 6.8, 2.0);
      pt.position.set(0, 1.5, 0);
      pt.castShadow = false;
      pt.name = `PoolPoint_${i}`;
      this.scene.add(pt);
      this._pointPool.push(pt);
    }
  }

  _buildArchitecturalPedestal() {
    if (this._pedestalGroup) {
      this.scene.remove(this._pedestalGroup);
    }
    const group = new THREE.Group();
    group.name = 'Arch_Pedestal_Group';

    // 1. 悬浮接地投影面
    this._plinthTrimMat = null;
    this._shadowGroundMat = new THREE.ShadowMaterial({
      color: 0x03060f,
      opacity: this._moodState.shadowPlaneOpacity,
    });
    const shadowGround = new THREE.Mesh(new THREE.PlaneGeometry(130, 130), this._shadowGroundMat);
    shadowGround.rotation.x = -Math.PI / 2;
    shadowGround.position.set(0, -0.015, 0);
    shadowGround.receiveShadow = true;
    shadowGround.userData.__skipAO = true;
    shadowGround.userData.__indoorOverlay = true;
    shadowGround.raycast = () => {};
    shadowGround.name = 'Studio_Shadow_Catcher';
    group.add(shadowGround);

    // 2. 数字孪生全息科技地网（抗锯齿双级 CAD 网格 + 72 刻度同心罗盘环 + 四角锚框 + 扫描脉冲）
    const tech = createTechStageMaterials();
    this._techStage = tech;

    const gridFloor = new THREE.Mesh(new THREE.PlaneGeometry(88, 88), tech.floorMat);
    gridFloor.rotation.x = -Math.PI / 2;
    gridFloor.position.set(0, -0.032, 0);
    gridFloor.renderOrder = -2;
    gridFloor.userData.__skipAO = true;
    gridFloor.userData.__indoorOverlay = true;
    gridFloor.raycast = () => {};
    gridFloor.name = 'TechStage_GridFloor';
    group.add(gridFloor);

    // 3. 慢速反向旋转的精密遥测弧环
    const orbitalRings = new THREE.Mesh(new THREE.PlaneGeometry(42, 42), tech.ringMat);
    orbitalRings.rotation.x = -Math.PI / 2;
    orbitalRings.position.set(0, -0.024, 0);
    orbitalRings.renderOrder = -1;
    orbitalRings.userData.__skipAO = true;
    orbitalRings.userData.__indoorOverlay = true;
    orbitalRings.raycast = () => {};
    orbitalRings.name = 'TechStage_OrbitalRings';
    group.add(orbitalRings);

    // 4. 外圈 3D 悬浮微光数据微粒（严格分布在建筑外围环带 R=11.5..34，不干扰室内家具）
    const pCount = 150;
    const positions = new Float32Array(pCount * 3);
    const seeds = new Float32Array(pCount);
    const sizes = new Float32Array(pCount);
    let seedState = 20260604;
    const nextRand = () => {
      seedState = (seedState * 1664525 + 1013904223) >>> 0;
      return seedState / 4294967296;
    };
    for (let i = 0; i < pCount; i += 1) {
      const ang = nextRand() * Math.PI * 2;
      const rad = 11.5 + Math.pow(nextRand(), 0.78) * 23.5;
      positions[i * 3] = Math.cos(ang) * rad;
      positions[i * 3 + 1] = nextRand() * 16.0;
      positions[i * 3 + 2] = Math.sin(ang) * rad;
      seeds[i] = nextRand();
      sizes[i] = 0.55 + nextRand() * 0.95;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    pGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const particles = new THREE.Points(pGeo, tech.particlesMat);
    particles.renderOrder = 1;
    particles.userData.__skipAO = true;
    particles.userData.__indoorOverlay = true;
    particles.raycast = () => {};
    particles.name = 'TechStage_AmbientParticles';
    group.add(particles);

    this._pedestalGroup = group;
    this.scene.add(group);
  }

  /**
   * 规范化并接入单个楼层的 GLB 模型、精装材质、房间灯光与智能设备绑定
   */
  _mountFloorModel(floorCfg, gltfScene) {
    const wrapper = new THREE.Group();
    wrapper.name = `FloorWrapper_${floorCfg.key}`;

    // 统一按 11.24m -> 14 单位归一化并水平居中，底面对齐本地 y = 0
    gltfScene.scale.setScalar(BUILDING_NORM_SCALE);
    gltfScene.updateMatrixWorld(true);
    const b0 = new THREE.Box3().setFromObject(gltfScene);
    const c0 = b0.getCenter(new THREE.Vector3());
    gltfScene.position.set(-c0.x, -b0.min.y, -c0.z);
    gltfScene.updateMatrixWorld(true);

    ensureMeshesVertexNormals(gltfScene);

    // 标记房间归属，用于 3D 点击聚焦
    floorCfg.rooms.forEach((rc) => {
      rc.anchors.forEach((nm) => {
        const obj = findObjectByNameOrPrefix(gltfScene, nm);
        if (obj) {
          obj.userData.roomKey = rc.key;
          obj.userData.floorKey = floorCfg.key;
        }
      });
    });

    const wallMaterials = [];
    const wallTopCaps = [];
    const zoneUniforms = createFloorZoneUniforms();
    const capMat = this._materialLib.createWallTopCapMaterial([this._wallClipPlane]);
    const floorBox = new THREE.Box3();
    const wallBox = new THREE.Box3();
    let hasFloor = false;
    let hasWall = false;

    const meshes = [];
    gltfScene.traverse((child) => {
      if (child.isMesh && !isOverlayHelperObject(child)) meshes.push(child);
    });

    const solidMatCache = new Map();
    const glassMatCache = new Map();
    const getEnhancedMat = (orig, role, meshName) => {
      if (!orig) return this._materialLib.createFurnitureMaterial(meshName);
      const cacheKey = `${orig.uuid}|${role}`;
      if (solidMatCache.has(cacheKey)) return solidMatCache.get(cacheKey);
      let mat;
      if (this._materialLib.hasAuthoredTexture(orig)) {
        mat = this._materialLib.enhanceAuthoredMaterial(orig, role);
      } else if (role === 'wall') {
        mat = this._materialLib.createWallMaterial([this._wallClipPlane]);
      } else if (role === 'floor') {
        mat = this._materialLib.createFloorMaterial(meshName);
      } else {
        mat = this._materialLib.createFurnitureMaterial(meshName);
      }
      if (role === 'wall') {
        mat.clippingPlanes = [this._wallClipPlane];
        mat.clipShadows = true;
        wallMaterials.push(mat);
      }
      solidMatCache.set(cacheKey, mat);
      return mat;
    };

    const attachDualGlassPass = (mesh, solidMats, opts) => {
      if (!mesh || !mesh.parent) return;
      let anyConverted = false;
      const glassMats = solidMats.map((sm) => {
        const mName = String((sm && sm.name) || '').toLowerCase();
        const isAlreadyGlassOrEmissive =
          !sm ||
          sm.transparent ||
          /glass|window|bottle|water|flame|led|glow|screen|monitor|projector|backlight/.test(mName) ||
          hasRealEmission(sm);

        if (isAlreadyGlassOrEmissive) {
          const skipClone = sm ? sm.clone() : null;
          if (skipClone) skipClone.visible = false;
          return skipClone;
        }

        anyConverted = true;
        const gKey = `${sm.uuid}|${opts.isWall ? 'w' : 'o'}|${opts.zonePad}|${opts.dormantAlpha}|${opts.rimScale}`;
        if (!sm.userData.__zoneGlassSolidInstalled) {
          installRoomGlassShader(sm, zoneUniforms, { ...opts, isGlassPass: false });
          sm.userData.__zoneGlassSolidInstalled = true;
        }
        if (glassMatCache.has(gKey)) {
          return glassMatCache.get(gKey);
        }
        const gm = sm.clone();
        if (opts.isWall) {
          gm.clippingPlanes = [this._wallClipPlane];
          gm.clipShadows = false;
        }
        installRoomGlassShader(gm, zoneUniforms, { ...opts, isGlassPass: true });
        glassMatCache.set(gKey, gm);
        return gm;
      });

      if (!anyConverted) return;

      const glassMesh = new THREE.Mesh(
        mesh.geometry,
        glassMats.length === 1 ? glassMats[0] : glassMats
      );
      glassMesh.name = `${mesh.name}_DormantGlass`;
      glassMesh.position.copy(mesh.position);
      glassMesh.quaternion.copy(mesh.quaternion);
      glassMesh.scale.copy(mesh.scale);
      glassMesh.castShadow = false;
      glassMesh.receiveShadow = false;
      glassMesh.renderOrder = opts.renderOrder || 2;
      glassMesh.userData.__skipAO = true;
      glassMesh.userData.__indoorOverlay = true;
      glassMesh.userData.__isGlassPass = true;
      glassMesh.raycast = () => {};
      mesh.parent.add(glassMesh);
    };

    const pickables = [];

    meshes.forEach((mesh) => {
      const name = mesh.name || '';
      if (isLabelMeshName(name)) {
        mesh.visible = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.userData.__skipAO = true;
        return;
      }

      mesh.userData.__floorOwner = floorCfg.key;
      pickables.push(mesh);

      const origMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const hasAnyAuthored = origMats.some((m) => this._materialLib.hasAuthoredTexture(m));
      const hasBuiltInTopCap = origMats.some((m) => m && /WallTopCap/i.test(m.name || ''));

      if (isWallMeshName(name)) {
        if (!hasAnyAuthored) applyWorldBoxUVs(mesh, 2.8);
        const nextMats = origMats.map((orig) => getEnhancedMat(orig, 'wall', name));
        mesh.material = nextMats.length === 1 ? nextMats[0] : nextMats;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.renderOrder = 0;

        attachDualGlassPass(mesh, nextMats, {
          isWall: true,
          zonePad: 0.14,
          dormantAlpha: 0.19,
          rimScale: 0.44,
          renderOrder: 3,
        });

        // 仅在休眠/玻璃态墙体呈现的冰蓝建筑轮廓线（38° 阈值忽略微倒角，避免拼缝白线）
        const edgeGeo = new THREE.EdgesGeometry(mesh.geometry, 38);
        const edgeMat = createGlassEdgeMaterial(zoneUniforms);
        const edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
        edgeLines.name = `${name}_GlassEdges`;
        edgeLines.renderOrder = 4;
        edgeLines.userData.__skipAO = true;
        edgeLines.userData.__indoorOverlay = true;
        edgeLines.raycast = () => {};
        mesh.add(edgeLines);

        const b = new THREE.Box3().setFromObject(mesh);
        if (!b.isEmpty()) {
          wallBox.union(b);
          hasWall = true;
        }

        if (!hasBuiltInTopCap) {
          const topCap = createWallTopCapMesh(mesh, capMat);
          if (topCap) {
            mesh.add(topCap);
            wallTopCaps.push(topCap);
          }
        }
      } else if (isFloorMeshName(name)) {
        if (!hasAnyAuthored) {
          const lower = name.toLowerCase();
          const tileScale = /kitchen|bath|toilet|wc|balcony|terrace|厨|卫|阳/.test(lower) ? 1.85 : 2.55;
          applyWorldBoxUVs(mesh, tileScale);
        }
        const nextMats = origMats.map((orig) => getEnhancedMat(orig, 'floor', name));
        mesh.material = nextMats.length === 1 ? nextMats[0] : nextMats;
        const isBaseSlab = /BaseSlab/i.test(name);
        mesh.castShadow = isBaseSlab;
        mesh.receiveShadow = true;
        mesh.renderOrder = 0;

        attachDualGlassPass(mesh, nextMats, {
          isWall: false,
          zonePad: isBaseSlab ? 0.16 : 0.02,
          dormantAlpha: isBaseSlab ? 0.22 : 0.34,
          rimScale: 0.11,
          renderOrder: 1,
        });

        if (!isBaseSlab) {
          const b = new THREE.Box3().setFromObject(mesh);
          if (!b.isEmpty()) {
            floorBox.union(b);
            hasFloor = true;
          }
        }
      } else {
        if (!hasAnyAuthored) applyWorldBoxUVs(mesh, 1.15);
        const nextMats = origMats.map((orig) => getEnhancedMat(orig, 'furniture', name));
        mesh.material = nextMats.length === 1 ? nextMats[0] : nextMats;
        const isGlassOrFX = /glass|window|flame|water|glow|led|curtain/i.test(name);
        mesh.castShadow = !isGlassOrFX;
        mesh.receiveShadow = !/flame|glow|led/i.test(name);
        mesh.renderOrder = 0;
        if (/flame|water|glow|led|glass/i.test(name)) {
          mesh.userData.__skipAO = true;
        } else if (!isSmartDeviceMesh(name, floorCfg)) {
          const isTrim = /Baseboard|Threshold|FeatureWall|Staircase/i.test(name);
          attachDualGlassPass(mesh, nextMats, {
            isWall: false,
            zonePad: isTrim ? 0.1 : 0.03,
            dormantAlpha: isTrim ? 0.26 : 0.46,
            rimScale: isTrim ? 0.2 : 0.14,
            renderOrder: 2,
          });
        }
      }
    });

    const fullBox = new THREE.Box3().setFromObject(gltfScene);
    const floorTopY = hasFloor ? floorBox.max.y : Math.max(0.14, fullBox.min.y + 0.16);
    const wallMinY = hasWall ? wallBox.min.y : floorTopY;
    const wallMaxY = hasWall ? wallBox.max.y : fullBox.max.y;

    wrapper.add(gltfScene);

    const lightsGroup = new THREE.Group();
    lightsGroup.name = `FloorLights_${floorCfg.key}`;
    wrapper.add(lightsGroup);

    const floorEntry = {
      config: floorCfg,
      wrapper,
      model: gltfScene,
      lightsGroup,
      wallMaterials,
      wallTopCaps,
      zoneUniforms,
      roomZones: [],
      pickables,
      floorTopY,
      wallMinY,
      wallMaxY,
      targetY: 0,
      currentY: 0,
      roomRigs: [],
      deviceRigs: [],
    };

    // 采集并写入本层每个房间的精确 XZ 矩形分区，驱动分房间实色/玻璃态着色与点击拾取
    floorCfg.rooms.slice(0, MAX_ROOM_ZONES).forEach((rc, idx) => {
      const rect = computeRoomZoneRect(floorEntry, rc);
      if (rect) {
        zoneUniforms.uZoneRects.value[idx].copy(rect);
        floorEntry.roomZones.push({ key: rc.key, index: idx, rect });
      }
    });
    zoneUniforms.uZoneCount.value = Math.min(floorCfg.rooms.length, MAX_ROOM_ZONES);

    this._buildFloorLightingRigs(floorEntry);
    this._bindFloorDevices(floorEntry);

    this._floors[floorCfg.key] = floorEntry;
    this._buildingGroup.add(wrapper);
  }

  _buildFloorLightingRigs(floorEntry) {
    const { config: floorCfg, lightsGroup, floorTopY, wallMaxY } = floorEntry;
    const wallH = Math.max(1.4, wallMaxY - floorTopY);
    const ceilingY = floorTopY + wallH * 0.88;
    const bounceY = floorTopY + wallH * 0.46;
    const labelY = floorTopY + wallH + 0.16;
    const heightScale = Math.pow(Math.max(1.5, ceilingY - floorTopY) / 1.9, 1.85);
    const bounceHeightScale = Math.pow(Math.max(1.0, bounceY - floorTopY) / 1.12, 1.5);

    floorCfg.rooms.forEach((cfg, roomIdx) => {
      const center = getRoomWrapperCenter(floorEntry, cfg);
      if (!center) return;
      const initColor = new THREE.Color(this._roomColors[cfg.key] || cfg.colorHex);
      const initBrightness = this._roomBrightness[cfg.key] ?? cfg.defaultBrightness;

      // 收紧房间漫反射补光半径，防止活跃房间的暖光隔墙溢出到相邻休眠玻璃房间
      const spotDistance = Math.max(cfg.spotDistance || 9.0, wallH * 3.5);
      const bounceDistance = Math.min(cfg.bounceDistance || 4.4, wallH * 1.48);

      // 1. 俯视友好的暖光磨砂玻璃灯珠 + 香槟金纤细腰环 + 柔和光晕精灵
      const fixtureGroup = new THREE.Group();
      fixtureGroup.position.set(center.x, ceilingY - 0.05, center.z);
      fixtureGroup.name = `Luminaire_${cfg.key}`;
      fixtureGroup.userData.__indoorOverlay = true;
      fixtureGroup.userData.__skipAO = true;

      const diffuserMat = new THREE.MeshStandardMaterial({
        color: 0xfff8ec,
        emissive: initColor.clone(),
        emissiveIntensity: 0,
        roughness: 0.28,
        metalness: 0.05,
        transparent: true,
        opacity: 0.92,
        toneMapped: true,
      });
      const diffuser = new THREE.Mesh(new THREE.SphereGeometry(0.105, 18, 14), diffuserMat);
      diffuser.scale.set(1.15, 0.72, 1.15);
      diffuser.userData.__skipAO = true;
      fixtureGroup.add(diffuser);

      const collarMat = new THREE.MeshStandardMaterial({
        color: 0xc9b48e,
        roughness: 0.32,
        metalness: 0.78,
        envMapIntensity: 0.9,
      });
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.011, 10, 24), collarMat);
      collar.rotation.x = Math.PI / 2;
      collar.userData.__skipAO = true;
      fixtureGroup.add(collar);

      const haloMat = new THREE.SpriteMaterial({
        map: this._lightPoolTex,
        color: initColor.clone(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: true,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(0.9, 0.9, 1);
      halo.userData.__skipAO = true;
      fixtureGroup.add(halo);
      lightsGroup.add(fixtureGroup);

      // 4. 柔和径向渐变地面间接光池
      const poolRadius = cfg.poolRadius || 1.75;
      const poolMat = new THREE.MeshBasicMaterial({
        map: this._lightPoolTex,
        color: initColor.clone(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: true,
      });
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(poolRadius * 2, poolRadius * 2), poolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(center.x, floorTopY + 0.016, center.z);
      pool.renderOrder = 4;
      pool.userData.__indoorOverlay = true;
      pool.userData.__skipAO = true;
      pool.name = `LightPool_${cfg.key}`;
      lightsGroup.add(pool);

      // 5. 3D 未来家毛玻璃交互胶囊（点击直接开关该房间灯光）
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'indoor-3d-pill';
      pill.setAttribute('data-room-key', cfg.key);
      pill.title = `点击切换 ${floorCfg.shortLabel} ${cfg.label} 灯光`;
      pill.style.cssText = [
        'position:absolute',
        'top:0',
        'left:0',
        'display:inline-flex',
        'align-items:center',
        'gap:6px',
        'padding:4px 10px 4px 8px',
        'border-radius:999px',
        'border:1px solid rgba(255,220,160,0.34)',
        'background:rgba(13,19,29,0.78)',
        'color:#f4ede1',
        'font-family:"Inter","PingFang SC","Microsoft YaHei UI",sans-serif',
        'font-size:11px',
        'font-weight:500',
        'letter-spacing:0.3px',
        'white-space:nowrap',
        'cursor:pointer',
        'pointer-events:auto',
        'backdrop-filter:blur(10px)',
        '-webkit-backdrop-filter:blur(10px)',
        'box-shadow:0 6px 20px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.08)',
        'transition:border-color 0.22s ease, background 0.22s ease, opacity 0.22s ease',
      ].join(';');

      const dot = document.createElement('span');
      dot.style.cssText =
        'width:7px;height:7px;border-radius:50%;flex-shrink:0;transition:background 0.2s, box-shadow 0.2s;';
      const textSpan = document.createElement('span');
      pill.appendChild(dot);
      pill.appendChild(textSpan);

      pill.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.toggleRoomLight(cfg.key);
      });

      const labelObj = new CSS2DObject(pill);
      labelObj.position.set(center.x, labelY, center.z);
      labelObj.name = `Label2D_${cfg.key}`;
      lightsGroup.add(labelObj);

      const initActive = initBrightness > 0.02 ? 1.0 : 0.0;
      const rig = {
        floorKey: floorCfg.key,
        floorShort: floorCfg.shortLabel,
        zoneIndex: roomIdx,
        zoneActiveCurrent: initActive,
        zoneActiveTarget: initActive,
        cfg,
        center: center.clone(),
        ceilingY,
        bounceY,
        floorTopY,
        spotDistance,
        bounceDistance,
        liveSpotIntensity: 0,
        liveBounceIntensity: 0,
        heightScale,
        bounceHeightScale,
        fixtureGroup,
        diffuserMat,
        halo,
        haloMat,
        pool,
        poolMat,
        labelObj,
        pillEl: pill,
        dotEl: dot,
        textEl: textSpan,
        currentBrightness: initBrightness,
        targetBrightness: initBrightness,
        currentColor: initColor.clone(),
        targetColor: initColor.clone(),
        _lastPillSig: '',
      };

      this._roomRigs[cfg.key] = rig;
      floorEntry.roomRigs.push(rig);
    });
  }

  /**
   * 绑定每层的可控家具与智能设备（支持窗帘开合、幕布升降、风扇旋转、壁炉火焰/泡池水光/灯带/屏幕开关）
   */
  _bindFloorDevices(floorEntry) {
    const { config: floorCfg, model } = floorEntry;
    model.updateMatrixWorld(true);
    const invWrapper = floorEntry.wrapper.matrixWorld.clone().invert();

    floorCfg.devices.forEach((devCfg) => {
      const matchedMeshes = [];
      const spinMeshes = [];
      const targetMaterials = [];
      const matSet = new Set();

      model.traverse((child) => {
        if (!child.isMesh) return;
        const nm = child.name || '';
        if (devCfg.excludeNames && devCfg.excludeNames.some((ex) => nm.includes(ex))) return;

        const nameHit = devCfg.matchNames && devCfg.matchNames.some((p) => nm === p || nm.startsWith(p));
        if (!nameHit) return;

        matchedMeshes.push(child);
        if (devCfg.spinNames && devCfg.spinNames.some((p) => nm.startsWith(p))) {
          spinMeshes.push(child);
        }

        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          if (!m) return;
          const mName = m.name || '';
          const shouldControlMat =
            !devCfg.matchMaterials ||
            devCfg.matchMaterials.some((mp) => mName.includes(mp));
          if (shouldControlMat && !matSet.has(m)) {
            matSet.add(m);
            // 记录原始自发光参数以便开关无缝还原
            if (m.userData.__origEmissive === undefined) {
              m.userData.__origEmissive = m.emissive ? m.emissive.clone() : new THREE.Color(0x000000);
              m.userData.__origEmissiveIntensity = m.emissiveIntensity || 0;
              m.userData.__origColor = m.color ? m.color.clone() : new THREE.Color(0xffffff);
            }
            targetMaterials.push(m);
          }
        });
      });

      // 窗帘：自动校准端边缩放锚点
      if (devCfg.kind === 'curtain') {
        matchedMeshes.forEach((m) => ensureEdgePivotForCurtain(m));
      }

      // 电动幕布：顶边对齐，收起时平滑缩回吊顶幕布盒
      if (devCfg.kind === 'projector') {
        matchedMeshes.forEach((m) => {
          ensureVerticalPivot(m, 'max');
          m.userData.__projBaseScaleY = m.userData.__vBaseScaleY || m.scale.y || 1;
        });
      }

      // 壁炉 / 篝火火焰：底边对齐，跳动时紧贴炉床不漂浮
      if (devCfg.kind === 'flame') {
        matchedMeshes.forEach((m) => {
          ensureVerticalPivot(m, 'min');
          m.userData.__flameBaseScaleY = m.userData.__vBaseScaleY || m.scale.y || 1;
        });
      }

      // 智能落地扇：把扇叶挂载到围绕旋转中心的 Pivot 以便平滑自转
      let fanPivot = null;
      if (devCfg.kind === 'fan' && spinMeshes.length) {
        const fanBox = new THREE.Box3();
        spinMeshes.forEach((m) => fanBox.union(new THREE.Box3().setFromObject(m)));
        const fanCenterWorld = fanBox.getCenter(new THREE.Vector3());
        const parent = spinMeshes[0].parent;
        if (parent) {
          parent.updateMatrixWorld(true);
          const localCenter = parent.worldToLocal(fanCenterWorld.clone());
          fanPivot = new THREE.Group();
          fanPivot.name = `FanSpinPivot_${devCfg.key}`;
          fanPivot.position.copy(localCenter);
          parent.add(fanPivot);
          spinMeshes.forEach((m) => {
            fanPivot.attach(m);
          });
        }
      }

      // 带局部氛围光源的设备（壁炉、影院幕布、星空泡池、户外篝火）：记录坐标交由全局点光源池动态分配
      let localLightAnchor = null;
      if (devCfg.localLightColor && matchedMeshes.length) {
        const devBox = new THREE.Box3();
        matchedMeshes.forEach((m) => devBox.union(new THREE.Box3().setFromObject(m)));
        if (!devBox.isEmpty()) {
          const cLocal = devBox.getCenter(new THREE.Vector3()).applyMatrix4(invWrapper);
          localLightAnchor = new THREE.Vector3(cLocal.x, cLocal.y + 0.35, cLocal.z);
        }
      }

      const initOn = Boolean(this._deviceStates[devCfg.key]);
      const rig = {
        floorKey: floorCfg.key,
        cfg: devCfg,
        meshes: matchedMeshes,
        materials: targetMaterials,
        fanPivot,
        localLightAnchor,
        liveLocalIntensity: 0,
        currentT: initOn ? 1 : 0,
        targetT: initOn ? 1 : 0,
        fanSpeed: initOn ? 7.5 : 0,
      };

      this._deviceRigs[devCfg.key] = rig;
      floorEntry.deviceRigs.push(rig);
    });
  }

  _updateFloorTargets(immediate = false) {
    const active = this._activeFloor;
    const isAll = active === 'all';
    const step = this._explodedView ? FLOOR_EXPLODED_STEP : FLOOR_STACK_STEP;

    FLOOR_LEVELS.forEach((fc) => {
      const entry = this._floors[fc.key];
      if (!entry) return;

      if (isAll) {
        entry.wrapper.visible = true;
        entry.targetY = fc.index * step;
      } else {
        const isSelected = fc.key === active;
        entry.wrapper.visible = isSelected;
        entry.targetY = 0;
      }

      if (immediate) {
        entry.currentY = entry.targetY;
        entry.wrapper.position.y = entry.currentY;
      }

      entry.roomRigs.forEach((rig) => {
        // 整栋视图下关闭 CSS2D 避免三层标签相互遮挡；单层视图下完整展示当前层房间胶囊
        if (rig.labelObj) {
          rig.labelObj.visible = Boolean(this._showLabels && !isAll && fc.key === active);
        }
      });
    });

    this._applyWallModeVisuals();
    this._updateShadowAndAOBounds();
  }

  _updateShadowAndAOBounds() {
    if (!this._sun) return;
    const isAll = this._activeFloor === 'all';
    const shadowHalf = isAll ? (this._explodedView ? 15.5 : 12.2) : 9.6;
    const cam = this._sun.shadow.camera;
    cam.left = -shadowHalf;
    cam.right = shadowHalf;
    cam.top = shadowHalf;
    cam.bottom = -shadowHalf;
    cam.updateProjectionMatrix();

    const targetY = isAll ? (this._explodedView ? FLOOR_EXPLODED_STEP : FLOOR_STACK_STEP) : 0.6;
    this._sun.target.position.set(0, targetY, 0);

    if (this.gtaoPass) {
      const maxH = isAll ? (this._explodedView ? FLOOR_EXPLODED_STEP * 2.8 : FLOOR_STACK_STEP * 3.3) : 5.2;
      const aoBox = new THREE.Box3(
        new THREE.Vector3(-9.2, -1.0, -9.2),
        new THREE.Vector3(9.2, maxH, 9.2)
      );
      this.gtaoPass.setSceneClipBox(aoBox);
    }
  }

  _applyWallModeVisuals() {
    const mode = this._wallMode;
    const isAll = this._activeFloor === 'all';
    const activeEntry = this._floors[this._activeFloor];

    if (mode === 'half' && !isAll && activeEntry) {
      const cutY = activeEntry.wallMinY + (activeEntry.wallMaxY - activeEntry.wallMinY) * 0.46;
      this._wallClipPlane.constant = cutY;
    } else {
      this._wallClipPlane.constant = 999;
    }

    Object.values(this._floors).forEach((entry) => {
      if (entry.zoneUniforms) {
        entry.zoneUniforms.uForceWallGlass.value = mode === 'translucent' ? 1.0 : 0.0;
        entry.zoneUniforms.uClipY.value = this._wallClipPlane.constant;
      }
      entry.wallTopCaps.forEach((cap) => {
        if (cap) cap.visible = mode === 'solid' || isAll;
      });
      entry.roomRigs.forEach((rig) => {
        if (rig.fixtureGroup) {
          rig.fixtureGroup.visible = mode !== 'half' || isAll;
        }
      });
    });

    if (this.gtaoPass && this.gtaoPass.normalMaterial) {
      const wantClip = mode === 'half' && !isAll;
      if (wantClip !== this._lastNormalClipOn) {
        this._lastNormalClipOn = wantClip;
        this.gtaoPass.normalMaterial.clippingPlanes = wantClip ? [this._wallClipPlane] : [];
        this.gtaoPass.normalMaterial.needsUpdate = true;
      }
    }
  }

  _applyAllRoomLightVisuals(forceImmediate = false, dt = 0.016) {
    const lerpAlpha = forceImmediate ? 1 : 1 - Math.exp(-dt * 9.5);
    const zoneLerp = forceImmediate ? 1 : 1 - Math.exp(-dt * 7.2);
    const roomScale = this._moodState.roomLightScale;
    const poolScale = this._moodState.poolOpacityScale;
    const selectedCfg = this._activeTab !== 'all' ? ROOM_MAP[this._activeTab] : null;

    Object.entries(this._roomRigs).forEach(([key, rig]) => {
      rig.currentBrightness += (rig.targetBrightness - rig.currentBrightness) * lerpAlpha;
      if (Math.abs(rig.targetBrightness - rig.currentBrightness) < 0.0008) {
        rig.currentBrightness = rig.targetBrightness;
      }
      rig.currentColor.lerp(rig.targetColor, lerpAlpha);

      // 决定本房间处于「正常实色 (1.0)」还是「休眠/未选中玻璃态 (0.0)」
      const sameFloorSelection = selectedCfg && selectedCfg.floorKey === rig.floorKey;
      const isExplicitlySelected = sameFloorSelection && key === this._activeTab;
      if (sameFloorSelection) {
        rig.zoneActiveTarget = isExplicitlySelected ? 1.0 : 0.0;
      } else {
        rig.zoneActiveTarget = rig.targetBrightness > 0.02 ? 1.0 : 0.0;
      }
      rig.zoneActiveCurrent += (rig.zoneActiveTarget - rig.zoneActiveCurrent) * zoneLerp;
      if (Math.abs(rig.zoneActiveTarget - rig.zoneActiveCurrent) < 0.002) {
        rig.zoneActiveCurrent = rig.zoneActiveTarget;
      }
      const floorEntry = this._floors[rig.floorKey];
      if (floorEntry && floorEntry.zoneUniforms && rig.zoneIndex < MAX_ROOM_ZONES) {
        floorEntry.zoneUniforms.uZoneActive.value[rig.zoneIndex] = rig.zoneActiveCurrent;
      }

      const rawRatio = clamp01(rig.currentBrightness / (rig.cfg.maxIntensity || 1));
      // 若用户明确选中了休眠房间，提供柔和展示照明让其正常实色材质清晰可见；未选中房间随玻璃态衰减暖光
      const effectiveRatio = isExplicitlySelected
        ? Math.max(rawRatio, 0.58)
        : rawRatio * rig.zoneActiveCurrent;
      const perceptual = effectiveRatio > 0.001 ? Math.pow(effectiveRatio, 1.32) : 0;

      rig.liveSpotIntensity = (rig.cfg.spotPeak || 16) * (rig.heightScale || 1) * perceptual * roomScale;
      rig.liveBounceIntensity = (rig.cfg.bouncePeak || 3.0) * (rig.bounceHeightScale || 1) * perceptual * roomScale;

      rig.diffuserMat.emissive.copy(rig.currentColor);
      rig.diffuserMat.emissiveIntensity = effectiveRatio > 0.01 ? 0.65 + effectiveRatio * 2.35 : 0.0;
      rig.diffuserMat.opacity = effectiveRatio > 0.01 ? 0.96 : 0.24;

      if (rig.halo && rig.haloMat) {
        rig.halo.visible = effectiveRatio > 0.015;
        rig.haloMat.color.copy(rig.currentColor);
        rig.haloMat.opacity = perceptual * 0.42 * poolScale;
        const hScale = 0.62 + effectiveRatio * 0.52;
        rig.halo.scale.set(hScale, hScale, 1);
      }

      rig.pool.visible = effectiveRatio > 0.015;
      rig.poolMat.color.copy(rig.currentColor);
      rig.poolMat.opacity = perceptual * 0.16 * poolScale;
      const pScale = 0.65 + effectiveRatio * 0.42;
      rig.pool.scale.set(pScale, pScale, 1);

      if (rig.pillEl && rig.dotEl && rig.textEl) {
        const targetRatio = clamp01(rig.targetBrightness / (rig.cfg.maxIntensity || 1));
        const pct = Math.round(targetRatio * 100);
        const isAwake = rig.zoneActiveTarget > 0.5;
        const isOn = pct > 0;
        const hexCss = `#${rig.targetColor.getHexString()}`;
        const isFocused = this._activeTab === 'all' || this._activeTab === key;
        const sig = `${pct}|${hexCss}|${isFocused ? 1 : 0}|${isAwake ? 1 : 0}`;
        if (rig._lastPillSig !== sig) {
          rig._lastPillSig = sig;
          rig.textEl.textContent = isOn ? `${rig.cfg.label} ${pct}%` : `${rig.cfg.label} 休眠`;
          rig.dotEl.style.background = isOn
            ? hexCss
            : isAwake
              ? '#ffd894'
              : 'rgba(130,178,240,0.65)';
          rig.dotEl.style.boxShadow = isOn
            ? `0 0 8px ${hexCss}`
            : '0 0 6px rgba(130,178,240,0.45)';
          rig.pillEl.style.borderColor = isAwake
            ? 'rgba(255,214,142,0.52)'
            : 'rgba(132,178,240,0.3)';
          rig.pillEl.style.background = isAwake
            ? 'rgba(15,21,32,0.82)'
            : 'rgba(17,28,48,0.66)';
          rig.pillEl.style.color = isAwake ? '#fff4de' : 'rgba(186,210,242,0.82)';
          rig.pillEl.style.opacity = isFocused ? '1' : '0.45';
        }
      }
    });
  }

  _updateDeviceVisuals(forceImmediate = false, dt = 0.016) {
    const alpha = forceImmediate ? 1 : 1 - Math.exp(-dt * 6.5);
    const tSec = this._elapsedSec;

    Object.values(this._deviceRigs).forEach((rig) => {
      rig.currentT += (rig.targetT - rig.currentT) * alpha;
      if (Math.abs(rig.targetT - rig.currentT) < 0.0005) rig.currentT = rig.targetT;
      const t = rig.currentT;
      const cfg = rig.cfg;

      if (cfg.kind === 'curtain') {
        const openS = cfg.openScale ?? 0.34;
        const closedS = cfg.closedScale ?? 1.0;
        const curS = openS + (closedS - openS) * t;
        rig.meshes.forEach((m) => {
          const ax = m.userData.__curtainAxis || cfg.axis || 'x';
          const base = m.userData.__curtainBaseScale || 1;
          m.scale[ax] = base * curS;
        });
        return;
      }

      if (cfg.kind === 'projector') {
        const dropScale = 0.04 + t * 0.96;
        rig.meshes.forEach((m) => {
          const baseY = m.userData.__projBaseScaleY || 1;
          m.scale.y = baseY * dropScale;
          m.visible = t > 0.02;
        });
        rig.materials.forEach((mat) => {
          if (mat.emissive) {
            mat.emissiveIntensity = t * (cfg.onIntensity || 1.6);
          }
        });
        if (rig.localLightAnchor) {
          rig.liveLocalIntensity = t * (cfg.localLightIntensity || 5.0) * this._moodState.roomLightScale;
        }
        return;
      }

      if (cfg.kind === 'fan') {
        const targetSpeed = rig.targetT > 0.5 ? 9.5 : 0.0;
        rig.fanSpeed += (targetSpeed - rig.fanSpeed) * (1 - Math.exp(-dt * 3.2));
        if (rig.fanPivot && rig.fanSpeed > 0.02) {
          // 扇叶绕风扇面法向旋转
          rig.fanPivot.rotation.z += rig.fanSpeed * dt;
        }
        rig.materials.forEach((mat) => {
          const mName = (mat.name || '').toLowerCase();
          if (mName.includes('glow') || mName.includes('cyan')) {
            if (mat.emissive) {
              mat.emissive.setHex(cfg.onEmissive || 0x5ad6ff);
              mat.emissiveIntensity = t * (cfg.onIntensity || 2.0);
            }
          }
        });
        return;
      }

      if (cfg.kind === 'flame') {
        const flicker = 0.86 + 0.14 * Math.sin(tSec * 9.3 + 0.7) + 0.08 * Math.cos(tSec * 17.1);
        rig.meshes.forEach((m) => {
          m.visible = t > 0.03;
          if (m.visible) {
            const baseY = m.userData.__flameBaseScaleY || 1;
            m.scale.y = baseY * (0.25 + t * 0.75 * flicker);
          }
        });
        rig.materials.forEach((mat) => {
          if (mat.emissive) {
            mat.emissive.setHex(cfg.onEmissive || 0xff6b1c);
            mat.emissiveIntensity = t * (cfg.onIntensity || 3.6) * flicker;
          }
        });
        if (rig.localLightAnchor) {
          rig.liveLocalIntensity =
            t * (cfg.localLightIntensity || 8.5) * flicker * this._moodState.roomLightScale;
        }
        return;
      }

      if (cfg.kind === 'water') {
        const shimmer = 0.92 + 0.08 * Math.sin(tSec * 3.1);
        rig.materials.forEach((mat) => {
          if (mat.emissive) {
            mat.emissiveIntensity = t * (cfg.onIntensity || 1.65) * shimmer;
          }
        });
        if (rig.localLightAnchor) {
          rig.liveLocalIntensity =
            t * (cfg.localLightIntensity || 9.0) * shimmer * this._moodState.roomLightScale;
        }
        return;
      }

      // screen / emissive / lamp
      rig.materials.forEach((mat) => {
        if (!mat || !mat.emissive) return;
        if (cfg.onEmissive !== undefined && !mat.emissiveMap) {
          mat.emissive.setHex(cfg.onEmissive);
        }
        mat.emissiveIntensity = t * (cfg.onIntensity || 1.8);
        // 屏幕待机时压暗底色，开机恢复鲜明画面
        if (cfg.kind === 'screen' && mat.userData.__origColor) {
          const factor = 0.15 + t * 0.85;
          mat.color.copy(mat.userData.__origColor).multiplyScalar(factor);
        }
      });
    });
  }

  /**
   * 将当前可见楼层的房间灯光与设备局部光动态映射到全局固定容量光源池（0 着色器重编译）
   */
  _syncGlobalLightPool() {
    if (!this._spotPool.length || !this._pointPool.length) return;
    const isAll = this._activeFloor === 'all';
    const visibleEntries = isAll
      ? Object.values(this._floors)
      : this._floors[this._activeFloor]
        ? [this._floors[this._activeFloor]]
        : [];

    const candidateRooms = [];
    const candidateDevLights = [];
    visibleEntries.forEach((entry) => {
      entry.roomRigs.forEach((rig) => {
        if (rig.liveSpotIntensity > 0.02 || rig.liveBounceIntensity > 0.01) {
          candidateRooms.push({ entry, rig });
        }
      });
      entry.deviceRigs.forEach((rig) => {
        if (rig.localLightAnchor && rig.liveLocalIntensity > 0.02) {
          candidateDevLights.push({ entry, rig });
        }
      });
    });

    // 优先把带阴影的 3 个聚光槽位分配给最亮的主空间
    const shadowCandidates = candidateRooms
      .filter((x) => x.rig.cfg.castShadow)
      .sort((a, b) => b.rig.liveSpotIntensity - a.rig.liveSpotIntensity);
    const shadowSet = new Set(shadowCandidates.slice(0, 3));
    const fillCandidates = candidateRooms
      .filter((x) => !shadowSet.has(x))
      .sort((a, b) => b.rig.liveSpotIntensity - a.rig.liveSpotIntensity);
    const orderedSpots = [...shadowCandidates.slice(0, 3), ...fillCandidates];

    for (let i = 0; i < this._spotPool.length; i += 1) {
      const spot = this._spotPool[i];
      const item = orderedSpots[i];
      if (item) {
        const { entry, rig } = item;
        const yOff = entry.currentY || 0;
        spot.color.copy(rig.currentColor);
        spot.intensity = rig.liveSpotIntensity;
        spot.distance = rig.spotDistance;
        spot.position.set(rig.center.x, yOff + rig.ceilingY, rig.center.z);
        spot.target.position.set(rig.center.x, yOff + rig.floorTopY, rig.center.z);
        spot.target.updateMatrixWorld();
      } else {
        spot.intensity = 0;
      }
    }

    // 点光源池前 8 槽用于房间漫反射暖光，后 2 槽用于壁炉/泡池/幕布等设备局部氛围光
    for (let i = 0; i < 8; i += 1) {
      const pt = this._pointPool[i];
      const item = orderedSpots[i];
      if (item) {
        const { entry, rig } = item;
        const yOff = entry.currentY || 0;
        pt.color.copy(rig.currentColor);
        pt.intensity = rig.liveBounceIntensity;
        pt.distance = rig.bounceDistance;
        pt.position.set(rig.center.x, yOff + rig.bounceY, rig.center.z);
      } else {
        pt.intensity = 0;
      }
    }

    candidateDevLights.sort((a, b) => b.rig.liveLocalIntensity - a.rig.liveLocalIntensity);
    for (let k = 0; k < 2; k += 1) {
      const pt = this._pointPool[8 + k];
      const item = candidateDevLights[k];
      if (item) {
        const { entry, rig } = item;
        const yOff = entry.currentY || 0;
        pt.color.setHex(rig.cfg.localLightColor || 0xffaa55);
        pt.intensity = rig.liveLocalIntensity;
        pt.distance = 6.8;
        pt.position.set(
          rig.localLightAnchor.x,
          yOff + rig.localLightAnchor.y,
          rig.localLightAnchor.z
        );
      } else {
        pt.intensity = 0;
      }
    }
  }

  /**
   * 在初始化阶段一次性预上传三层所有贴图并预编译着色器，切层时首帧零卡顿
   */
  _prewarmAllFloors() {
    if (!this.renderer || !this.scene || !this.camera) return;
    const prevVis = {};
    Object.entries(this._floors).forEach(([k, entry]) => {
      prevVis[k] = entry.wrapper.visible;
      entry.wrapper.visible = true;
    });

    const texSet = new Set();
    this._buildingGroup.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (!m) return;
        ['map', 'normalMap', 'roughnessMap', 'aoMap', 'emissiveMap'].forEach((slot) => {
          if (m[slot]) texSet.add(m[slot]);
        });
      });
    });
    texSet.forEach((tex) => {
      try {
        this.renderer.initTexture(tex);
      } catch (e) {
        // ignore unsupported texture init
      }
    });

    // 一次性缓存所有 __skipAO 对象，避免每帧全场景 traverse
    this._skipAOObjects = [];
    this.scene.traverse((obj) => {
      if (obj.userData && obj.userData.__skipAO) {
        this._skipAOObjects.push(obj);
      }
    });

    try {
      this.renderer.compile(this.scene, this.camera);
      // 预渲染 1 帧完整后处理管线（含 ShadowMap + GTAOPass + 玻璃双通道），消除首次切层编译卡顿
      if (this.composer) {
        this.composer.render(0.016);
      }
    } catch (e) {
      console.warn('Precompile skipped:', e);
    }

    Object.entries(this._floors).forEach(([k, entry]) => {
      entry.wrapper.visible = Boolean(prevVis[k]);
    });
  }

  _updateMoodInterpolation(dt) {
    const t = 1 - Math.exp(-dt * 4.8);
    const s = this._moodState;
    const g = this._moodTarget;

    s.ambientColor.lerp(g.ambientColor, t);
    s.ambientIntensity += (g.ambientIntensity - s.ambientIntensity) * t;
    s.hemiSky.lerp(g.hemiSky, t);
    s.hemiGround.lerp(g.hemiGround, t);
    s.hemiIntensity += (g.hemiIntensity - s.hemiIntensity) * t;
    s.keyColor.lerp(g.keyColor, t);
    s.keyIntensity += (g.keyIntensity - s.keyIntensity) * t;
    s.keyPos.lerp(g.keyPos, t);
    s.rimColor.lerp(g.rimColor, t);
    s.rimIntensity += (g.rimIntensity - s.rimIntensity) * t;
    s.rimPos.lerp(g.rimPos, t);
    s.envIntensity += (g.envIntensity - s.envIntensity) * t;
    s.exposure += (g.exposure - s.exposure) * t;
    s.bloomStrength += (g.bloomStrength - s.bloomStrength) * t;
    s.bloomRadius += (g.bloomRadius - s.bloomRadius) * t;
    s.bloomThreshold += (g.bloomThreshold - s.bloomThreshold) * t;
    s.gtaoIntensity += (g.gtaoIntensity - s.gtaoIntensity) * t;
    s.roomLightScale += (g.roomLightScale - s.roomLightScale) * t;
    s.poolOpacityScale += (g.poolOpacityScale - s.poolOpacityScale) * t;
    s.shadowPlaneOpacity += (g.shadowPlaneOpacity - s.shadowPlaneOpacity) * t;
    s.plinthTrimColor.lerp(g.plinthTrimColor, t);

    if (this._ambientLight) {
      this._ambientLight.color.copy(s.ambientColor);
      this._ambientLight.intensity = s.ambientIntensity;
    }
    if (this._hemiLight) {
      this._hemiLight.color.copy(s.hemiSky);
      this._hemiLight.groundColor.copy(s.hemiGround);
      this._hemiLight.intensity = s.hemiIntensity;
    }
    if (this._sun) {
      this._sun.color.copy(s.keyColor);
      this._sun.intensity = s.keyIntensity;
      this._sun.position.copy(s.keyPos);
    }
    if (this._rimLight) {
      this._rimLight.color.copy(s.rimColor);
      this._rimLight.intensity = s.rimIntensity;
      this._rimLight.position.copy(s.rimPos);
    }
    if (this.scene && 'environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = s.envIntensity;
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = s.exposure;
    }
    if (this.bloomPass) {
      this.bloomPass.strength = s.bloomStrength;
      this.bloomPass.radius = s.bloomRadius;
      this.bloomPass.threshold = s.bloomThreshold;
    }
    if (this.gtaoPass) {
      this.gtaoPass.blendIntensity = s.gtaoIntensity;
    }
    if (this._shadowGroundMat) {
      this._shadowGroundMat.opacity = s.shadowPlaneOpacity;
    }
    if (this._plinthTrimMat) {
      this._plinthTrimMat.color.copy(s.plinthTrimColor);
    }
  }

  _updateFloorGlide(dt) {
    const alpha = 1 - Math.exp(-dt * 7.5);
    Object.values(this._floors).forEach((entry) => {
      if (Math.abs(entry.targetY - entry.currentY) > 0.001) {
        entry.currentY += (entry.targetY - entry.currentY) * alpha;
        entry.wrapper.position.y = entry.currentY;
      } else if (entry.currentY !== entry.targetY) {
        entry.currentY = entry.targetY;
        entry.wrapper.position.y = entry.currentY;
      }
    });
  }

  _handlePointerDown = (event) => {
    this._pointerDownPos.x = event.clientX;
    this._pointerDownPos.y = event.clientY;
  };

  _handlePointerClick = (event) => {
    if (!this.renderer || !this.camera || !this._buildingGroup) return;
    const moved = Math.hypot(
      event.clientX - this._pointerDownPos.x,
      event.clientY - this._pointerDownPos.y
    );
    if (moved > 5) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this._pointer.set(x, y);
    this._raycaster.setFromCamera(this._pointer, this.camera);

    const pickables = [];
    Object.values(this._floors).forEach((entry) => {
      if (!entry.wrapper.visible || !entry.pickables) return;
      for (let i = 0; i < entry.pickables.length; i += 1) {
        const m = entry.pickables[i];
        if (m.visible) pickables.push(m);
      }
    });

    const hit = this._raycaster.intersectObjects(pickables, false)[0];
    if (!hit || !hit.object) {
      // 点击空白背景：解除单房间聚焦，恢复按活跃/休眠状态自动区分实色与玻璃态
      if (this._activeTab !== 'all') {
        this.setActiveTab('all');
        this._frameActiveFloor(false);
        if (typeof this.onRoomChange === 'function') this.onRoomChange('all');
      }
      return;
    }

    const floorKey = hit.object.userData.floorKey || hit.object.userData.__floorOwner;
    if (this._activeFloor === 'all' && floorKey) {
      this.setActiveFloor(floorKey);
      return;
    }

    let roomKey = hit.object.userData.roomKey;
    if (!roomKey && floorKey && this._floors[floorKey]) {
      const entry = this._floors[floorKey];
      const p = hit.point;
      const found = entry.roomZones.find(
        (z) => p.x >= z.rect.x - 0.25 && p.x <= z.rect.z + 0.25 && p.z >= z.rect.y - 0.25 && p.z <= z.rect.w + 0.25
      );
      if (found) roomKey = found.key;
    }
    if (!roomKey) return;

    this.setActiveTab(roomKey);
    this.focusRoom(roomKey);
    if (typeof this.onRoomChange === 'function') this.onRoomChange(roomKey);
  };

  _animateCameraTo(target, distance, orthoHalfY, preferredDir = null) {
    if (!this.camera || !this.controls || !target) return;
    if (this._cameraTween) this._cameraTween.cancelled = true;
    const tween = { cancelled: false };
    this._cameraTween = tween;

    const startTarget = this.controls.target.clone();
    const startPos = this.camera.position.clone();
    const startHalfY = this._orthoHalfY;

    let dir = preferredDir ? preferredDir.clone().normalize() : startPos.clone().sub(startTarget);
    if (dir.lengthSq() < 0.01) dir.set(-0.72, 1.05, 0.86);
    dir.normalize();
    if (!preferredDir) {
      dir.y = Math.max(0.42, Math.min(0.76, dir.y));
      dir.normalize();
    }

    const endPos = target.clone().add(dir.multiplyScalar(distance));
    const duration = 580;
    const start = performance.now();

    const step = (now) => {
      if (tween.cancelled || !this.camera || !this.controls) return;
      const t = Math.min(1, (now - start) / duration);
      const k = 1 - Math.pow(1 - t, 3);

      this.controls.target.lerpVectors(startTarget, target, k);
      this.camera.position.lerpVectors(startPos, endPos, k);
      this._orthoHalfY = startHalfY + (orthoHalfY - startHalfY) * k;
      this._syncCameras();

      if (t < 1) {
        requestAnimationFrame(step);
      } else if (this._cameraTween === tween) {
        this._cameraTween = null;
      }
    };
    requestAnimationFrame(step);
  }

  _frameActiveFloor(immediate = false) {
    const isAll = this._activeFloor === 'all';
    let target;
    let dist;
    let halfY;
    let dir;

    if (isAll) {
      const midY = this._explodedView ? FLOOR_EXPLODED_STEP * 1.05 : FLOOR_STACK_STEP * 1.15;
      target = new THREE.Vector3(0, midY, 0);
      dist = this._explodedView ? 48 : 38;
      halfY = this._explodedView ? 14.2 : 11.6;
      dir = new THREE.Vector3(-0.78, 0.62, 0.86).normalize();
    } else {
      target = new THREE.Vector3(0, 0.9, 0);
      dist = 30.5;
      halfY = 9.2;
      // 2F 西南露台 + 主卧全景视角从西南偏南俯瞰最惊艳；1F/3F 同样通透
      dir =
        this._activeFloor === 'f2'
          ? new THREE.Vector3(-0.68, 1.12, 0.86).normalize()
          : this._activeFloor === 'f3'
            ? new THREE.Vector3(0.62, 1.08, 0.92).normalize()
            : new THREE.Vector3(0.72, 1.08, 0.84).normalize();
    }

    if (immediate) {
      const pos = target.clone().add(dir.multiplyScalar(dist));
      this._perspCamera.position.copy(pos);
      this._orthoCamera.position.copy(pos);
      this.controls.target.copy(target);
      this._orthoHalfY = halfY;
      this._syncCameras();
      this.controls.update();
    } else {
      this._animateCameraTo(target, dist, halfY, dir);
    }
  }

  init() {
    return new Promise((resolve, reject) => {
      const report = (progress, stage) => this.modelProgressCallback({ progress, stage });
      if (!this.container) {
        reject(new Error('容器不存在'));
        return;
      }

      report(6, '初始化三层数字孪生渲染管线');
      this.scene = new THREE.Scene();
      this.scene.background = this._getBackdropTexture(this._mood);

      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      const aspect = w / h;

      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(w, h);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.AgXToneMapping;
      this.renderer.toneMappingExposure = this._moodState.exposure;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.localClippingEnabled = true;

      this.container.appendChild(this.renderer.domElement);
      this.renderer.domElement.addEventListener('pointerdown', this._handlePointerDown);
      this.renderer.domElement.addEventListener('click', this._handlePointerClick);

      this.labelRenderer = new CSS2DRenderer();
      this.labelRenderer.setSize(w, h);
      this.labelRenderer.domElement.style.position = 'absolute';
      this.labelRenderer.domElement.style.top = '0';
      this.labelRenderer.domElement.style.left = '0';
      this.labelRenderer.domElement.style.zIndex = '2';
      this.labelRenderer.domElement.style.textAlign = 'left';
      this.labelRenderer.domElement.style.pointerEvents = 'none';
      this.container.appendChild(this.labelRenderer.domElement);

      this._materialLib = new ArchMaterialLibrary(this.renderer);
      this._lightPoolTex = createSoftLightPoolTexture(256);

      this._applyRoomEnvironmentPMREM();
      this._tryLoadExrEnvironment();

      this._perspCamera = new THREE.PerspectiveCamera(32, aspect, 0.25, 220);
      this._orthoCamera = new THREE.OrthographicCamera(
        -this._orthoHalfY * aspect,
        this._orthoHalfY * aspect,
        this._orthoHalfY,
        -this._orthoHalfY,
        0.25,
        220
      );
      this.camera = this._cameraMode === 'ortho' ? this._orthoCamera : this._perspCamera;

      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.085;
      this.controls.minPolarAngle = Math.PI * 0.1;
      this.controls.maxPolarAngle = Math.PI * 0.48;
      this.controls.minDistance = 5.5;
      this.controls.maxDistance = 74.0;
      this.controls.addEventListener('start', () => {
        if (this._cameraTween) {
          this._cameraTween.cancelled = true;
          this._cameraTween = null;
        }
      });

      this._buildingGroup = new THREE.Group();
      this._buildingGroup.name = 'SmartVilla_3Floors';
      this.scene.add(this._buildingGroup);

      this._buildGlobalLights();
      this._buildArchitecturalPedestal();
      this._buildPostProcessing(w, h);

      report(20, '并行加载 1F / 2F / 3F 精装模型');
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath(DRACO_DECODER_URL);
      loader.setDRACOLoader(draco);

      const loadSingleFloor = (floorCfg) =>
        new Promise((resFloor) => {
          const attempt = (url, retried) => {
            loader.load(
              url,
              (gltf) => resFloor({ floorCfg, scene: gltf.scene }),
              undefined,
              () => {
                if (!retried && floorCfg.fallbackPath && floorCfg.fallbackPath !== url) {
                  attempt(floorCfg.fallbackPath, true);
                } else {
                  resFloor({ floorCfg, scene: null });
                }
              }
            );
          };
          attempt(floorCfg.glbPath, false);
        });

      let loadedCount = 0;
      const promises = FLOOR_LEVELS.map((fc) =>
        loadSingleFloor(fc).then((result) => {
          loadedCount += 1;
          report(20 + Math.round((loadedCount / FLOOR_LEVELS.length) * 72), `已加载 ${fc.label}`);
          return result;
        })
      );

      Promise.all(promises)
        .then((results) => {
          draco.dispose();
          results.forEach(({ floorCfg, scene: floorScene }) => {
            if (floorScene) {
              this._mountFloorModel(floorCfg, floorScene);
            }
          });

          if (!this._floors[this._activeFloor]) {
            const firstKey = Object.keys(this._floors)[0] || 'f1';
            this._activeFloor = firstKey;
          }

          this._updateFloorTargets(true);
          this._applyAllRoomLightVisuals(true, 0.016);
          this._updateDeviceVisuals(true, 0.016);
          this._syncGlobalLightPool();
          this._frameActiveFloor(true);

          report(96, '预编译三层 GPU 材质与玻璃着色器');
          this._prewarmAllFloors();

          report(100, '三层空间就绪');
          resolve();
        })
        .catch((err) => {
          draco.dispose();
          reject(err);
        });

      this._onResize = () => this.syncSize();
      window.addEventListener('resize', this._onResize);
      this._lastFrameTime = performance.now();
      this._tick();
    });
  }

  _syncCameras() {
    if (!this.container) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;

    if (this._perspCamera) {
      this._perspCamera.aspect = aspect;
      this._perspCamera.updateProjectionMatrix();
    }
    if (this._orthoCamera) {
      const halfY = this._orthoHalfY;
      this._orthoCamera.left = -halfY * aspect;
      this._orthoCamera.right = halfY * aspect;
      this._orthoCamera.top = halfY;
      this._orthoCamera.bottom = -halfY;
      this._orthoCamera.updateProjectionMatrix();
    }
  }

  syncSize() {
    if (!this.container || !this.renderer || !this.composer) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const pr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    if (this.labelRenderer) this.labelRenderer.setSize(w, h);
    this._syncCameras();
  }

  // ==================== 楼层控制 API ====================

  getFloors() {
    return FLOOR_LEVELS.map((fc) => {
      const litRooms = fc.rooms.filter((r) => (this._roomBrightness[r.key] ?? r.defaultBrightness) > 0.02).length;
      const activeDevices = fc.devices.filter((d) => Boolean(this._deviceStates[d.key])).length;
      return {
        key: fc.key,
        shortLabel: fc.shortLabel,
        label: fc.label,
        subtitle: fc.subtitle,
        loaded: Boolean(this._floors[fc.key]),
        litRooms,
        totalRooms: fc.rooms.length,
        activeDevices,
        totalDevices: fc.devices.length,
      };
    });
  }

  getActiveFloor() {
    return this._activeFloor;
  }

  setActiveFloor(floorKey) {
    if (floorKey !== 'all' && !FLOOR_MAP[floorKey]) return;
    this._activeFloor = floorKey;
    this._activeTab = 'all';
    this._updateFloorTargets(false);
    this._frameActiveFloor(false);
    this._applyAllRoomLightVisuals(false, 0.016);
    if (typeof this.onFloorChange === 'function') {
      this.onFloorChange(floorKey);
    }
    if (typeof this.onLightChange === 'function') {
      this.onLightChange(this.getRoomList());
    }
    if (typeof this.onDeviceChange === 'function') {
      this.onDeviceChange(this.getDeviceList());
    }
  }

  setExplodedView(enabled) {
    this._explodedView = Boolean(enabled);
    let switchedFloor = false;
    if (this._activeFloor !== 'all' && this._explodedView) {
      this._activeFloor = 'all';
      this._activeTab = 'all';
      switchedFloor = true;
    }
    this._updateFloorTargets(false);
    this._frameActiveFloor(false);
    this._applyAllRoomLightVisuals(false, 0.016);
    if (switchedFloor) {
      if (typeof this.onFloorChange === 'function') this.onFloorChange('all');
      if (typeof this.onLightChange === 'function') this.onLightChange(this.getRoomList());
      if (typeof this.onDeviceChange === 'function') this.onDeviceChange(this.getDeviceList());
    }
  }

  getExplodedView() {
    return this._explodedView;
  }

  // ==================== 灯光与氛围 API ====================

  setLightingMood(moodKey) {
    const preset = LIGHTING_MOODS[moodKey];
    if (!preset) return;
    this._mood = moodKey;
    this._moodTarget = this._cloneMoodNumbers(preset);
    if (this.scene) {
      this.scene.background = this._getBackdropTexture(moodKey);
    }
    const tintHex = moodKey === 'day' ? 0x45628a : moodKey === 'dusk' ? 0x2a3556 : 0x1b263e;
    const rimHex = moodKey === 'day' ? 0xa9cbf2 : moodKey === 'dusk' ? 0x8ea6d8 : 0x789cd2;
    Object.values(this._floors).forEach((entry) => {
      if (entry.zoneUniforms) {
        entry.zoneUniforms.uGlassTint.value.setHex(tintHex);
        entry.zoneUniforms.uGlassRim.value.setHex(rimHex);
      }
    });
    if (this._techStage && this._techStage.shared) {
      const st = this._techStage.shared;
      if (moodKey === 'day') {
        st.uGridColor.value.setHex(0x4c78ad);
        st.uAccentColor.value.setHex(0x9bd0ff);
        st.uOpacityScale.value = 0.72;
      } else if (moodKey === 'dusk') {
        st.uGridColor.value.setHex(0x886db8);
        st.uAccentColor.value.setHex(0xf4be7c);
        st.uOpacityScale.value = 0.86;
      } else {
        st.uGridColor.value.setHex(0x3b84dc);
        st.uAccentColor.value.setHex(0x6ee2ff);
        st.uOpacityScale.value = 1.0;
      }
    }
    if (typeof this.onMoodChange === 'function') {
      this.onMoodChange(moodKey);
    }
  }

  getLightingMood() {
    return this._mood;
  }

  setWallMode(modeKey) {
    if (!WALL_MODES.some((m) => m.key === modeKey)) return;
    this._wallMode = modeKey;
    this._applyWallModeVisuals();
  }

  getWallMode() {
    return this._wallMode;
  }

  setCameraMode(mode) {
    if (mode !== 'perspective' && mode !== 'ortho') return;
    if (this._cameraMode === mode || !this._perspCamera || !this._orthoCamera) return;

    const prevCam = this.camera;
    const target = this.controls ? this.controls.target.clone() : new THREE.Vector3(0, 0.8, 0);
    const dist = prevCam.position.distanceTo(target);

    if (mode === 'ortho') {
      const fovRad = THREE.MathUtils.degToRad(this._perspCamera.fov);
      this._orthoHalfY = Math.max(2.6, Math.tan(fovRad * 0.5) * dist);
      this._orthoCamera.position.copy(prevCam.position);
      this._orthoCamera.quaternion.copy(prevCam.quaternion);
      this._orthoCamera.zoom = 1;
      this.camera = this._orthoCamera;
    } else {
      const fovRad = THREE.MathUtils.degToRad(this._perspCamera.fov);
      const effectiveHalfY = this._orthoHalfY / Math.max(0.2, this._orthoCamera.zoom || 1);
      const nextDist = Math.max(5.5, Math.min(68, effectiveHalfY / Math.tan(fovRad * 0.5)));
      const dir = prevCam.position.clone().sub(target).normalize();
      this._perspCamera.position.copy(target).add(dir.multiplyScalar(nextDist));
      this.camera = this._perspCamera;
    }

    this._cameraMode = mode;
    this._syncCameras();
    if (this.controls) {
      this.controls.object = this.camera;
      this.controls.update();
    }
    if (this.renderPass) this.renderPass.camera = this.camera;
    if (this.gtaoPass) {
      this.gtaoPass.camera = this.camera;
      this.gtaoPass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = this.camera.isPerspectiveCamera ? 1 : 0;
      this.gtaoPass.gtaoMaterial.needsUpdate = true;
    }
  }

  getCameraMode() {
    return this._cameraMode;
  }

  setLabelsVisible(visible) {
    this._showLabels = Boolean(visible);
    const isAll = this._activeFloor === 'all';
    Object.values(this._floors).forEach((entry) => {
      entry.roomRigs.forEach((rig) => {
        if (rig.labelObj) {
          rig.labelObj.visible = Boolean(this._showLabels && !isAll && entry.config.key === this._activeFloor);
        }
      });
    });
  }

  setActiveTab(tabKey) {
    this._activeTab = ROOM_MAP[tabKey] ? tabKey : 'all';
    this._applyAllRoomLightVisuals(false, 0.016);
  }

  getRoomList(floorKey = null) {
    const targetFloor = floorKey || this._activeFloor;
    const list = targetFloor === 'all'
      ? ALL_ROOMS
      : ALL_ROOMS.filter((r) => r.floorKey === targetFloor);
    return list.map((room) => ({
      key: room.key,
      floorKey: room.floorKey,
      floorShort: room.floorShort,
      label: room.label,
      intensity: Number((this._roomBrightness[room.key] ?? room.defaultBrightness).toFixed(2)),
      maxIntensity: room.maxIntensity,
      colorHex: this._roomColors[room.key] ?? room.colorHex,
    }));
  }

  setRoomBrightness(roomKey, value) {
    const cfg = ROOM_MAP[roomKey];
    if (!cfg) return;
    const max = cfg.maxIntensity || 1;
    const next = Math.max(0, Math.min(Number(value) || 0, max));
    this._roomBrightness[roomKey] = next;
    if (next > 0.05) this._lastNonZeroBrightness[roomKey] = next;
    const rig = this._roomRigs[roomKey];
    if (rig) rig.targetBrightness = next;
    if (typeof this.onLightChange === 'function') {
      this.onLightChange(this.getRoomList());
    }
  }

  toggleRoomLight(roomKey) {
    const cfg = ROOM_MAP[roomKey];
    if (!cfg) return;
    const cur = this._roomBrightness[roomKey] ?? 0;
    const next = cur > 0.04 ? 0 : this._lastNonZeroBrightness[roomKey] || 0.75;
    this.setRoomBrightness(roomKey, next);
  }

  setFloorLightsAll(floorKey, ratio) {
    const targetRooms =
      floorKey === 'all' ? ALL_ROOMS : ALL_ROOMS.filter((r) => r.floorKey === floorKey);
    targetRooms.forEach((r) => {
      const next = Math.max(0, Math.min((r.maxIntensity || 1) * ratio, r.maxIntensity || 1));
      this._roomBrightness[r.key] = next;
      if (next > 0.05) this._lastNonZeroBrightness[r.key] = next;
      const rig = this._roomRigs[r.key];
      if (rig) rig.targetBrightness = next;
    });
    if (typeof this.onLightChange === 'function') {
      this.onLightChange(this.getRoomList());
    }
  }

  setAllColorTemp(hex, floorKey = null) {
    const tf = floorKey || this._activeFloor;
    const targetRooms = tf === 'all' ? ALL_ROOMS : ALL_ROOMS.filter((r) => r.floorKey === tf);
    targetRooms.forEach((r) => {
      this._roomColors[r.key] = hex;
      const rig = this._roomRigs[r.key];
      if (rig) rig.targetColor.setHex(hex);
    });
    if (typeof this.onLightChange === 'function') {
      this.onLightChange(this.getRoomList());
    }
  }

  // ==================== 分层家具与智能设备开关 API ====================

  getDeviceList(floorKey = null) {
    const tf = floorKey || this._activeFloor;
    const list = tf === 'all' ? ALL_DEVICES : ALL_DEVICES.filter((d) => d.floorKey === tf);
    return list.map((d) => ({
      key: d.key,
      floorKey: d.floorKey,
      floorShort: d.floorShort,
      label: d.label,
      roomLabel: d.roomLabel,
      kind: d.kind,
      isOn: Boolean(this._deviceStates[d.key]),
      accentColor: d.accentColor || 0xffcb80,
    }));
  }

  setDeviceState(deviceKey, isOn) {
    if (!DEVICE_MAP[deviceKey]) return;
    const flag = Boolean(isOn);
    this._deviceStates[deviceKey] = flag;
    const rig = this._deviceRigs[deviceKey];
    if (rig) rig.targetT = flag ? 1 : 0;
    if (typeof this.onDeviceChange === 'function') {
      this.onDeviceChange(this.getDeviceList());
    }
  }

  toggleDevice(deviceKey) {
    if (!DEVICE_MAP[deviceKey]) return;
    this.setDeviceState(deviceKey, !this._deviceStates[deviceKey]);
  }

  setFloorDevicesAll(floorKey, isOn) {
    const flag = Boolean(isOn);
    const list =
      floorKey === 'all' ? ALL_DEVICES : ALL_DEVICES.filter((d) => d.floorKey === floorKey);
    list.forEach((d) => {
      this._deviceStates[d.key] = flag;
      const rig = this._deviceRigs[d.key];
      if (rig) rig.targetT = flag ? 1 : 0;
    });
    if (typeof this.onDeviceChange === 'function') {
      this.onDeviceChange(this.getDeviceList());
    }
  }

  focusRoom(roomKey) {
    if (!this.camera || !this.controls) return;
    if (roomKey === 'all') {
      this._activeTab = 'all';
      this._applyAllRoomLightVisuals(false, 0.016);
      if (typeof this.onRoomChange === 'function') this.onRoomChange('all');
      this._frameActiveFloor(false);
      return;
    }
    const cfg = ROOM_MAP[roomKey];
    if (!cfg) return;
    if (this._activeFloor !== cfg.floorKey) {
      this.setActiveFloor(cfg.floorKey);
    }
    this._activeTab = roomKey;
    this._applyAllRoomLightVisuals(false, 0.016);
    if (typeof this.onRoomChange === 'function') this.onRoomChange(roomKey);
    const entry = this._floors[cfg.floorKey];
    if (!entry) return;
    const box = getRoomWorldBox(entry, cfg);
    if (!box) return;
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z);
    const localCenter = getRoomWrapperCenter(entry, cfg);
    const target = localCenter
      ? new THREE.Vector3(localCenter.x, entry.targetY + entry.floorTopY + 0.55, localCenter.z)
      : box.getCenter(new THREE.Vector3());
    const dist = Math.max(span * 2.5, 11.8);
    const halfY = Math.max(span * 1.05, 3.8);
    this._animateCameraTo(target, dist, halfY);
  }

  _tick = () => {
    this._animationId = requestAnimationFrame(this._tick);
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTime) / 1000));
    this._lastFrameTime = now;
    this._elapsedSec += dt;

    if (this.controls) this.controls.update();
    this._updateFloorGlide(dt);
    this._updateMoodInterpolation(dt);
    this._applyAllRoomLightVisuals(false, dt);
    this._updateDeviceVisuals(false, dt);
    this._syncGlobalLightPool();
    if (this._techStage && this._techStage.shared) {
      this._techStage.shared.uTime.value = this._elapsedSec;
    }

    if (this.composer) this.composer.render(dt);
    if (this.labelRenderer && this.scene && this.camera) {
      this.labelRenderer.render(this.scene, this.camera);
    }
  };

  dispose() {
    if (this._animationId) cancelAnimationFrame(this._animationId);
    this._animationId = null;
    if (this._cameraTween) this._cameraTween.cancelled = true;
    this._cameraTween = null;
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    this._onResize = null;

    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }

    const disposeObj = (obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
        ms.forEach((m) => m && typeof m.dispose === 'function' && m.dispose());
      }
    };

    if (this._buildingGroup) {
      this._buildingGroup.traverse(disposeObj);
      if (this.scene) this.scene.remove(this._buildingGroup);
      this._buildingGroup = null;
    }
    if (this._pedestalGroup) {
      this._pedestalGroup.traverse(disposeObj);
      if (this.scene) this.scene.remove(this._pedestalGroup);
      this._pedestalGroup = null;
    }
    this._techStage = null;
    if (this._lightPoolTex) {
      this._lightPoolTex.dispose();
      this._lightPoolTex = null;
    }
    Object.values(this._backdropTextures).forEach((tex) => tex && tex.dispose());
    this._backdropTextures = {};
    if (this._materialLib) {
      this._materialLib.dispose();
      this._materialLib = null;
    }
    if (this.scene) {
      this._disposeSceneEnvironment();
      this.scene.background = null;
      this.scene.clear();
      this.scene = null;
    }
    if (this.gtaoPass) {
      this.gtaoPass.dispose();
      this.gtaoPass = null;
    }
    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.outputPass) {
      this.outputPass.dispose();
      this.outputPass = null;
    }
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    this.renderPass = null;

    if (this.renderer) {
      if (this.renderer.domElement) {
        this.renderer.domElement.removeEventListener('pointerdown', this._handlePointerDown);
        this.renderer.domElement.removeEventListener('click', this._handlePointerClick);
        if (this.renderer.domElement.parentNode) {
          this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
        }
      }
      this.renderer.dispose();
      this.renderer = null;
    }
    if (this.labelRenderer) {
      if (this.labelRenderer.domElement && this.labelRenderer.domElement.parentNode) {
        this.labelRenderer.domElement.parentNode.removeChild(this.labelRenderer.domElement);
      }
      this.labelRenderer = null;
    }
    this._floors = {};
    this._roomRigs = {};
    this._deviceRigs = {};
    this._spotPool = [];
    this._pointPool = [];
    this._skipAOObjects = [];
    this._perspCamera = null;
    this._orthoCamera = null;
    this.camera = null;
    this.container = null;
  }
}

export {
  TAB_HIGHLIGHT_MAP,
  LIGHTING_MOODS,
  WALL_MODES,
  COLOR_TEMP_PRESETS,
  FLOOR_LEVELS,
  GLB_PATH_PRIMARY,
  GLB_PATH_FALLBACK,
  DRACO_DECODER_URL,
  ENV_EXR_PATH,
};
