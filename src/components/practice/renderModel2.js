/* eslint-disable no-debugger */
/* eslint-disable no-unused-vars */
/* eslint-disable no-async-promise-executor */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer";
//import fragmentShader from "./fragment.glsl";
class renderModel {
  constructor(selector) {
    this.container = document.querySelector(selector);
    this.progress = 1.0;
    this.materialShader;
    this.cityGroup;
    this.circleMesh;
    this.circleShader;
    // 相机
    this.camera;
    // 场景
    this.scene;
    //渲染器
    this.renderer;
    // 控制器
    this.controls;
    // 模型
    this.model;
    // 标记模型
    this.maskModel;
    // 加载进度监听
    this.loadingManager = new THREE.LoadingManager();
    //文件加载器类型
    this.fileLoaderMap = {
      glb: new GLTFLoader(),
      fbx: new FBXLoader(this.loadingManager),
      gltf: new GLTFLoader(),
      obj: new OBJLoader(this.loadingManager),
    };
    //模型动画列表
    this.modelAnimation;
    //模型动画对象
    this.animationMixer;
    this.animationColock = new THREE.Clock();
    //动画帧
    this.animationFrame;
    // 轴动画帧
    this.rotationAnimationFrame;
    // 动画构造器
    this.animateClipAction = null;
    // 动画循环方式枚举
    this.loopMap = {
      LoopOnce: THREE.LoopOnce,
      LoopRepeat: THREE.LoopRepeat,
      LoopPingPong: THREE.LoopPingPong,
    };
    // 模型骨架
    this.skeletonHelper;
    // 网格辅助线
    this.gridHelper;
    // 坐标轴辅助线
    this.axesHelper;
    // 环境光
    this.ambientLight;
    //平行光
    this.directionalLight;
    // 平行光辅助线
    this.directionalLightHelper;
    // 点光源
    this.pointLight;
    //点光源辅助线
    this.pointLightHelper;
    //聚光灯
    this.spotLight;
    //聚光灯辅助线
    this.spotLightHelper;
    //模型平面
    this.planeGeometry;
    //模型材质列表
    this.modelMaterialList;
    // 效果合成器
    this.effectComposer;
    this.outlinePass;
    this.warnOutlinePass;
    // 动画渲染器
    this.renderAnimation;
    // 碰撞检测
    this.raycaster = new THREE.Raycaster();
    // 鼠标位置
    this.mouse = new THREE.Vector2();
    // 模型自带贴图
    this.modelTextureMap;
    // 辉光效果合成器
    this.glowComposer;
    // 辉光渲染器
    this.unrealBloomPass;
    // 需要辉光的材质
    this.glowMaterialList;
    this.materials = {};
    // 拖拽对象控制器
    this.dragControls;
    // 是否显示材质标签
    this.hoverMeshTag = true;
    // 窗口变化监听事件
    this.onWindowResizesListener;
    // 鼠标点击事件
    this.onMouseClickListener;
    // 鼠标按下
    this.onMouseDownListener;
    // 鼠标移动
    this.onMouseMoveListener;
    // 模型上传进度条回调函数
    this.modelProgressCallback = (e) => e;
    // 视角模式：'top' 俯视 | 'front' 正视
    this.cameraViewMode = 'top';
  }
  init() {
    return new Promise(async (reslove, reject) => {
      const report = (p, stage) => this.modelProgressCallback({ progress: p, stage });
      report(5, '初始化场景');
      this.initScene();
      report(15, '创建渲染器');
      this.initRender();
      report(25, '设置相机');
      this.initCamera();
      report(35, '初始化控制器');
      this.initControls();
      report(45, '创建环境');
      this.createHelper();
      this.createLight();

      await this.loadGlbModel(report);
      this.onWindowResizesListener = () => this.syncSize();
      window.addEventListener('resize', this.onWindowResizesListener);
      // 场景渲染
      this.sceneAnimation();
      reslove(true);
    });
  }

  // 加载 fangwu.glb 模型
  loadGlbModel(report) {
    return new Promise((resolve, reject) => {
      report(55, '加载模型中');
      this.fileLoaderMap.glb.load(
        '/room/fangwu.glb',
        (gltf) => {
          this.model = gltf.scene;
          this.model.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(this.model);
          const center = box.getCenter(new THREE.Vector3());
          const size = box.getSize(new THREE.Vector3());
          // 正确的居中+缩放：先缩放，再用缩放后包围盒居中
          const maxSize = Math.max(size.x, size.y, size.z) || 1;
          const scale = 15 / maxSize;
          this.model.scale.setScalar(scale);
          // 重新算缩放后的包围盒，再平移让中心落到原点
          const box2 = new THREE.Box3().setFromObject(this.model);
          const center2 = box2.getCenter(new THREE.Vector3());
          const size2 = box2.getSize(new THREE.Vector3());
          this.model.position.sub(center2);
          // 保存地板 Y（缩放居中后的底面）
          this._houseFloorY = box2.min.y - center2.y;
          this._houseBox = {
            min: box2.min.clone().sub(center2),
            max: box2.max.clone().sub(center2),
            size: size2,
          };
          // 全息投影材质：半透明蓝色 + 轻微发光
          this.model.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = false;
            child.receiveShadow = false;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            child.material = mats.map(() => new THREE.MeshStandardMaterial({
              color: 0x00cfff,
              emissive: new THREE.Color(0x003a6e),
              emissiveIntensity: 0.6,
              roughness: 0.3,
              metalness: 0.1,
              transparent: true,
              opacity: 0.55,
              side: THREE.DoubleSide,
              depthWrite: false,
            }));
            if (child.material.length === 1) child.material = child.material[0];
          });

          this.scene.add(this.model);
          // 俯视距离：基于 XZ 最大边，确保全貌可见（fov=45 下 tan(22.5°)≈0.414）
          const maxXZ = Math.max(size2.x, size2.z);
          const distTop  = (maxXZ / 2 / Math.tan((45 / 2) * Math.PI / 180)) * 1.35;
          // 正视距离：从斜前方看，Z 方向退开足够
          const distFront = maxXZ * 0.9;
          this.camera.position.set(0, distTop, 0);
          this.controls.target.set(0, 0, 0);
          this.cameraViewMode = 'top';
          this._cameraDistTop  = distTop;
          this._cameraDistFront = distFront;
          this.camera.lookAt(0, 0, 0);
          this.camera.updateMatrixWorld(true);
          this.controls.update();
          this.syncSize();
          this.createRoomLights();
          this.createHologramFX();
          this.loadPersonModel();
          report(100, '加载完成');
          resolve();
        },
        (xhr) => {
          const total = xhr.total || 1;
          const p = total > 0 ? Math.round(55 + (xhr.loaded / total) * 40) : 55;
          report(Math.min(p, 95), '加载模型中');
        },
        (err) => reject(err)
      );
    });
  }

  // 同步渲染器和相机尺寸（解决 flex 布局下初始尺寸为 0 的问题）
  syncSize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const { clientWidth, clientHeight } = this.container;
    if (clientWidth > 0 && clientHeight > 0) {
      this.renderer.setSize(clientWidth, clientHeight);
      if (this.labelRenderer) this.labelRenderer.setSize(clientWidth, clientHeight);
      this.camera.aspect = clientWidth / clientHeight;
      this.camera.updateProjectionMatrix();
    }
  }

  // 更新场景
  sceneAnimation() {
    const delta = this.animationColock.getDelta();
    if (this.personAnimMixer) this.personAnimMixer.update(delta);
    if (this._fpMode) {
      this._updateFP(delta);
    } else {
      this.controls.update();
    }
    this._updateScanLine(delta);
    this.renderer.render(this.scene, this.camera);
    if (this.labelRenderer && !this._fpMode) {
      this.labelRenderer.render(this.scene, this.camera);
    }
    this.renderAnimation = requestAnimationFrame(() => this.sceneAnimation());
  }

  // ── 第一人称看房 ──────────────────────────────────────
  // 进入第一人称模式
  enterFirstPerson() {
    if (!this.personModel) return;
    this._fpMode = true;
    this.controls.enabled = false;

    // 第一人称状态
    this._fpYaw   = 0;
    this._fpPitch = 0;
    this._fpKeys  = {};

    // 相机 fov 改为第一人称典型值
    this.camera.fov  = 70;
    this.camera.near = 0.05;
    this.camera.updateProjectionMatrix();

    // 眼高偏移 = 身高 * 92%（相对于脚底 position.y 的偏移量）
    const personH = this._personHeightWorld ?? 1.8;
    this._fpEyeOffset = personH * 0.92;

    // 房屋边界（用加载时保存的居中后包围盒，加 margin 防穿墙）
    const hb = this._houseBox;
    const margin = 0.3;
    this._fpBounds = hb ? {
      minX: hb.min.x + margin, maxX: hb.max.x - margin,
      minZ: hb.min.z + margin, maxZ: hb.max.z - margin,
    } : { minX: -6, maxX: 6, minZ: -6, maxZ: 8 };

    // 初始 yaw = 0（面向 -Z 方向，正对房间内部）
    this._fpYaw = 0;

    // 隐藏小人自身 & 全息特效（第一人称室内不需要）
    this.personModel.visible = false;
    if (this._holoGroup) this._holoGroup.visible = false;
    if (this.labelRenderer && this.labelRenderer.domElement) {
      this.labelRenderer.domElement.style.display = 'none';
    }

    // 进入第一人称：背景纯黑，房屋改为实心白模（非全息）
    if (this.scene) this.scene.background = new THREE.Color(0x000000);
    if (this.model) {
      this.model.traverse((child) => {
        if (!child.isMesh) return;
        const prev = child.material;
        const prevArr = Array.isArray(prev) ? prev : [prev];
        child._prevMaterials = prevArr;
        const white = new THREE.MeshStandardMaterial({
          color: 0xf5f5f5,
          roughness: 0.7,
          metalness: 0.05,
          side: THREE.DoubleSide,
          transparent: false,
        });
        child.material = prevArr.length > 1 ? prevArr.map(() => white.clone()) : white;
        if (Array.isArray(child.material) && child.material.length === 1) child.material = child.material[0];
      });
    }

    this._updateFPCamera();

    // 键盘监听
    this._fpKeyDown = (e) => {
      this._fpKeys[e.code] = true;
      // 防止 WASD/方向键触发页面滚动
      if (['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    };
    this._fpKeyUp = (e) => { this._fpKeys[e.code] = false; };
    window.addEventListener('keydown', this._fpKeyDown);
    window.addEventListener('keyup',   this._fpKeyUp);

    // 鼠标拖拽转向（按住左键拖动）
    this._fpMouseState = { down: false, lastX: 0, lastY: 0 };
    this._fpMouseDown  = (e) => {
      if (e.button !== 0) return;
      this._fpMouseState.down  = true;
      this._fpMouseState.lastX = e.clientX;
      this._fpMouseState.lastY = e.clientY;
    };
    this._fpMouseMove  = (e) => {
      if (!this._fpMouseState.down) return;
      const dx = e.clientX - this._fpMouseState.lastX;
      const dy = e.clientY - this._fpMouseState.lastY;
      this._fpYaw   -= dx * 0.004;
      this._fpPitch -= dy * 0.003;
      this._fpPitch  = Math.max(-Math.PI * 0.4, Math.min(Math.PI * 0.4, this._fpPitch));
      this._fpMouseState.lastX = e.clientX;
      this._fpMouseState.lastY = e.clientY;
    };
    this._fpMouseUp = () => { this._fpMouseState.down = false; };
    this.container.addEventListener('mousedown', this._fpMouseDown);
    window.addEventListener('mousemove',  this._fpMouseMove);
    window.addEventListener('mouseup',    this._fpMouseUp);
  }

  // 退出第一人称模式
  exitFirstPerson() {
    this._fpMode = false;
    this.controls.enabled = true;

    // 恢复小人 & 全息特效
    if (this.personModel) this.personModel.visible = true;
    if (this._holoGroup) this._holoGroup.visible = true;
    if (this.labelRenderer && this.labelRenderer.domElement) {
      this.labelRenderer.domElement.style.display = '';
    }

    // 恢复房屋全息材质 & 背景
    if (this.model) {
      this.model.traverse((child) => {
        if (!child.isMesh) return;
        const prev = child._prevMaterials;
        if (!prev) return;
        const curr = Array.isArray(child.material) ? child.material : [child.material];
        curr.forEach((m) => m.dispose && m.dispose());
        child.material = prev.length > 1 ? prev : prev[0];
        delete child._prevMaterials;
      });
    }
    if (this.scene && this._sceneBackground) this.scene.background = this._sceneBackground;

    // 恢复相机参数
    this.camera.fov  = 45;
    this.camera.near = 1;
    this.camera.updateProjectionMatrix();

    // 恢复到俯视
    this.cameraViewMode = 'top';
    const distTop = this._cameraDistTop ?? 30;
    this.controls.target.set(0, 0, 0);
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.camera.position.set(0, distTop, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld(true);
    this.controls.update();

    // 移除监听
    window.removeEventListener('keydown', this._fpKeyDown);
    window.removeEventListener('keyup',   this._fpKeyUp);
    this.container.removeEventListener('mousedown', this._fpMouseDown);
    window.removeEventListener('mousemove', this._fpMouseMove);
    window.removeEventListener('mouseup',   this._fpMouseUp);
    this._fpKeys = {};
    if (this.container) this.container.style.cursor = '';
  }

  // 每帧更新第一人称逻辑
  _updateFP(delta) {
    if (!this.personModel) return;
    const speed = 3.5 * delta;
    const keys  = this._fpKeys || {};

    // 以 yaw 角计算前向/右向（只在 XZ 平面移动）
    const sinY = Math.sin(this._fpYaw);
    const cosY = Math.cos(this._fpYaw);
    const forward = new THREE.Vector3(-sinY, 0, -cosY);
    const right   = new THREE.Vector3( cosY, 0, -sinY);

    const move = new THREE.Vector3();
    if (keys['KeyW'] || keys['ArrowUp'])    move.addScaledVector(forward,  1);
    if (keys['KeyS'] || keys['ArrowDown'])  move.addScaledVector(forward, -1);
    if (keys['KeyA'] || keys['ArrowLeft'])  move.addScaledVector(right,   -1);
    if (keys['KeyD'] || keys['ArrowRight']) move.addScaledVector(right,    1);

    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed);
      // 用 position（局部坐标）移动，因为小人是直接 add 到 scene 的
      const newPos = this.personModel.position.clone().add(move);

      // 用世界坐标做边界 clamp
      const wp = new THREE.Vector3();
      this.personModel.getWorldPosition(wp);
      const wNewX = wp.x + move.x;
      const wNewZ = wp.z + move.z;
      const b = this._fpBounds;
      const clampedX = Math.max(b.minX, Math.min(b.maxX, wNewX));
      const clampedZ = Math.max(b.minZ, Math.min(b.maxZ, wNewZ));
      // 将 clamp 后的世界坐标转回局部（小人父节点是 scene，世界 = 局部）
      newPos.x = this.personModel.position.x + (clampedX - wp.x);
      newPos.z = this.personModel.position.z + (clampedZ - wp.z);

      // Y 保持不变（贴地板）
      newPos.y = this.personModel.position.y;
      this.personModel.position.copy(newPos);
      this.personModel.rotation.y = this._fpYaw + Math.PI;
    }

    this._updateFPCamera();
  }

  // 同步相机到小人头顶
  _updateFPCamera() {
    if (!this.personModel || !this.camera) return;
    const eyeH = this._fpEyeOffset ?? 1.44;

    const wp = new THREE.Vector3();
    this.personModel.getWorldPosition(wp);

    // 相机放头部位置，沿朝向方向稍微前移一点点（避免贴近墙面）
    const camX = wp.x;
    const camY = wp.y + eyeH;
    const camZ = wp.z;
    this.camera.position.set(camX, camY, camZ);

    // 视线方向
    const cosPitch = Math.cos(this._fpPitch);
    const lookTarget = new THREE.Vector3(
      camX - Math.sin(this._fpYaw) * cosPitch,
      camY + Math.sin(this._fpPitch),
      camZ - Math.cos(this._fpYaw) * cosPitch
    );
    this.camera.lookAt(lookTarget);

    if (this.container) {
      this.container.style.cursor = this._fpMouseState && this._fpMouseState.down ? 'grabbing' : 'grab';
    }
  }

  // 创建渲染器
  initRender() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    const { clientHeight, clientWidth } = this.container;
    this.renderer.setSize(clientWidth, clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    this.container.appendChild(this.renderer.domElement);

    // CSS2D 标签渲染器（用于房间名悬浮标签）
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(clientWidth, clientHeight);
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.top = '0';
    this.labelRenderer.domElement.style.left = '0';
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    this.container.appendChild(this.labelRenderer.domElement);
  }

  // 创建相机
  initCamera() {
    const { clientHeight, clientWidth } = this.container;
    this.camera = new THREE.PerspectiveCamera(
      45,
      clientWidth / clientHeight,
      1,
      1000
    );
    this.camera.position.set(0, 100, 0);
  }

  // 创建场景
  initScene() {
    this.scene = new THREE.Scene();
    const bgTexture = new THREE.TextureLoader().load('/city/group/background.jpg');
    this.scene.background = bgTexture;
    this._sceneBackground = bgTexture;
  }

  // 创建控制器（俯视视角，目标在场景中心）
  initControls() {
    let controls = new OrbitControls(this.camera, this.renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.7;
    controls.enableZoom = true;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.5;
    controls.enablePan = true;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI * 0.45;

    // let cameraStartPostion, cameraEndPostion;
    // controls.addEventListener("start", () => {
    //   cameraStartPostion = this.camera.position.clone();
    //   controls.isClickLock = false;
    // });

    // controls.addEventListener("end", () => {
    //   console.log(this.camera.position);
    //   console.log(this.controls.target);
    //   cameraEndPostion = this.camera.position;
    //   const startXYZ = Object.values(cameraStartPostion).reduce(function (
    //     prev,
    //     curr
    //   ) {
    //     return prev + curr;
    //   });
    //   const endXYZ = Object.values(cameraEndPostion).reduce(function (
    //     prev,
    //     curr
    //   ) {
    //     return prev + curr;
    //   });
    //   if (Math.abs(endXYZ - startXYZ) < 0.1) {
    //     controls.isClickLock = false;
    //   } else {
    //     controls.isClickLock = true;
    //   }
    //   cameraStartPostion = null;
    //   cameraEndPostion = null;
    // });
    this.controls = controls;
  }

  // 创建辅助线
  createHelper() {
    //网格辅助线
    this.gridHelper = new THREE.GridHelper(
      4,
      10,
      "rgb(193,193,193)",
      "rgb(193,193,193)"
    );
    this.gridHelper.position.set(0, -0.59, -0.1);
    this.gridHelper.visible = false;
    this.scene.add(this.gridHelper);
    // 坐标轴辅助线（隐藏）
    this.axesHelper = new THREE.AxesHelper(50);
    this.axesHelper.visible = false;
    this.scene.add(this.axesHelper);
    // 开启阴影
    this.renderer.shadowMap.enabled = true;
  }

  // 创建光源
  createLight() {
    // 均匀环境光，消除死黑阴影
    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambient);

    // 主光：顶部偏前，模拟日光/室内主灯
    const main = new THREE.DirectionalLight(0xffffff, 0.8);
    main.position.set(5, 15, 8);
    main.castShadow = true;
    main.shadow.mapSize.set(2048, 2048);
    main.shadow.camera.near = 0.5;
    main.shadow.camera.far = 80;
    main.shadow.camera.left = -20;
    main.shadow.camera.right = 20;
    main.shadow.camera.top = 20;
    main.shadow.camera.bottom = -20;
    main.shadow.bias = -0.001;
    this.scene.add(main);

    // 补光：对面方向，减少对比度过强
    const fill = new THREE.DirectionalLight(0xcce8ff, 0.4);
    fill.position.set(-8, 10, -6);
    this.scene.add(fill);

    // 底部反光，模拟地面反射
    const bounce = new THREE.DirectionalLight(0xfff5e0, 0.2);
    bounce.position.set(0, -5, 0);
    this.scene.add(bounce);
  }

  // ── 全息科技效果 ──────────────────────────────────────
  createHologramFX() {
    const hb = this._houseBox;
    if (!hb) return;
    const { min, max, size } = hb;

    this._holoGroup = new THREE.Group();

    // 1. 地板科技网格
    const gridSize = Math.max(size.x, size.z) * 1.1;
    const divisions = 20;
    const grid = new THREE.GridHelper(gridSize, divisions, 0x00cfff, 0x004466);
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    grid.position.y = min.y - 0.01;
    this._holoGroup.add(grid);

    // 2. 扫描光束（薄平面从底往上扫）
    const scanGeo = new THREE.PlaneGeometry(size.x * 1.05, size.z * 1.05);
    const scanMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._scanMesh = new THREE.Mesh(scanGeo, scanMat);
    this._scanMesh.rotation.x = Math.PI / 2;
    this._scanMesh.position.set(0, min.y, 0);
    this._holoGroup.add(this._scanMesh);
    this._scanDir = 1;
    this._scanY   = min.y;
    this._scanMin = min.y;
    this._scanMax = max.y;

    // 3. 扫描线拖尾
    const trailGeo = new THREE.PlaneGeometry(size.x * 1.05, 0.12);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._scanTrail = new THREE.Mesh(trailGeo, trailMat);
    this._scanTrail.rotation.x = Math.PI / 2;
    this._scanTrail.position.set(0, min.y, 0);
    this._holoGroup.add(this._scanTrail);

    this.scene.add(this._holoGroup);

    // 4. 房间名称 CSS2D 标签
    this._roomLabels = [];
    if (this.roomLights) {
      this.roomLights.forEach((room) => {
        const div = document.createElement('div');
        div.className = 'room-label-3d';
        div.textContent = room.label;
        div.style.cssText = `
          color: #00e5ff;
          font-size: 13px;
          font-weight: 600;
          letter-spacing: 1.5px;
          padding: 3px 10px;
          background: rgba(0,20,50,0.55);
          border: 1px solid rgba(0,200,255,0.5);
          border-radius: 4px;
          white-space: nowrap;
          pointer-events: none;
          text-shadow: 0 0 8px #00cfff, 0 0 2px #fff;
          box-shadow: 0 0 8px rgba(0,200,255,0.3);
        `;
        const label = new CSS2DObject(div);
        // 标签悬浮在房间点光源位置上方
        const lh = min.y + size.y * 0.65;
        label.position.set(room.x, lh, room.z);
        this.scene.add(label);
        this._roomLabels.push(label);
      });
    }
  }

  // 每帧更新扫描线位置
  _updateScanLine(delta) {
    if (!this._scanMesh || !this._houseBox || this._fpMode) return;
    const speed = this._houseBox.size.y * 0.6; // 高度/秒
    this._scanY += this._scanDir * speed * delta;
    if (this._scanY >= this._scanMax) { this._scanY = this._scanMax; this._scanDir = -1; }
    if (this._scanY <= this._scanMin) { this._scanY = this._scanMin; this._scanDir = 1; }
    this._scanMesh.position.y  = this._scanY;
    if (this._scanTrail) this._scanTrail.position.y = this._scanY;
    // 扫描线透明度随边界脉冲
    const edgeFade = 1 - Math.pow(
      Math.abs(this._scanY - (this._scanMin + this._scanMax) / 2) /
      ((this._scanMax - this._scanMin) / 2), 2);
    this._scanMesh.material.opacity  = 0.08 + edgeFade * 0.18;
    if (this._scanTrail) this._scanTrail.material.opacity = 0.4 + edgeFade * 0.4;
  }

  // 各房间点光源配置（color:色温, intensity:初始亮度, distance:影响半径）
  createRoomLights() {
    this.roomLights = [
      // 主卧：暖黄，中等亮度，较大房间
      { key: 'master',  label: '主卧',    x:  3.5, z: -4.0, color: 0xffdd99, intensity: 1.8, distance: 7  },
      // 次卧：暖白，略暗，小房间
      { key: 'second',  label: '次卧',    x: -4.0, z: -4.0, color: 0xfff0cc, intensity: 1.2, distance: 5  },
      // 客卧：粉暖，柔和，装饰感
      { key: 'guest',   label: '客卧',    x:  3.5, z:  5.5,  color: 0xffe0d0, intensity: 1.5, distance: 6  },
      // 客餐厅：冷白，最亮，大空间双灯
      { key: 'living',  label: '客餐厅',  x:  0.5, z:  1.0,  color: 0xffffff, intensity: 2.8, distance: 10 },
      // 卫生间1：冷白，明亮实用
      { key: 'toilet1', label: '卫生间1', x: -1.0, z: -4.2, color: 0xe8f4ff, intensity: 2.2, distance: 4  },
      // 卫生间2：同上
      { key: 'toilet2', label: '卫生间2', x: -4.5, z:  0.5,  color: 0xe8f4ff, intensity: 2.0, distance: 4  },
      // 厨房：冷白偏亮，操作台照明
      { key: 'kitchen', label: '厨房',    x: -4.0, z:  4.5,  color: 0xf0f8ff, intensity: 2.5, distance: 5  },
    ];
    this.roomLights.forEach((room) => {
      const light = new THREE.PointLight(room.color, room.intensity, room.distance);
      light.position.set(room.x, 1.8, room.z);
      this.scene.add(light);
      room.light = light;
    });
    // 客餐厅加第二盏灯增强大空间照明
    const light2 = new THREE.PointLight(0xffffff, 1.8, 8);
    light2.position.set(0.5, 1.8, 3.5);
    this.scene.add(light2);
    const living = this.roomLights.find((r) => r.key === 'living');
    if (living) living.light2 = light2;
  }

  // 设置某个房间的亮度 intensity，同步第二盏灯（客餐厅）
  setRoomBrightness(key, value) {
    if (!this.roomLights) return;
    const room = this.roomLights.find((r) => r.key === key);
    if (!room) return;
    if (room.light) room.light.intensity = value;
    // 客餐厅副灯联动，保持约 60% 亮度比
    if (room.light2) room.light2.intensity = value * 0.6;
  }

  // 获取所有房间列表（供 UI 使用），附带最大亮度上限
  getRoomList() {
    if (!this.roomLights) return [];
    return this.roomLights.map((r) => ({
      key: r.key,
      label: r.label,
      intensity: r.light ? r.light.intensity : r.intensity,
      maxIntensity: r.distance >= 9 ? 4 : r.distance >= 6 ? 3 : 2.5,
      colorHex: r.color,
    }));
  }

  // 加载小人模型（看房功能）
  loadPersonModel() {
    const loader = new GLTFLoader();
    loader.load('/room/xiaoren.glb', (gltf) => {
      this.personModel = gltf.scene;
      this.personModel.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(this.personModel);
      const rawSize = rawBox.getSize(new THREE.Vector3());

      // 房屋已知: min.y=-1.17, max.y=+1.17, 高度=2.34
      // 目标身高 = 房高 * 78%（约 1.82），贴近真实人体比例
      const houseH = this._houseBox ? this._houseBox.size.y : 2.34;
      const targetHeight = houseH * 0.78;
      const personScale = targetHeight / (rawSize.y || 1);
      this.personModel.scale.setScalar(personScale);

      // 缩放后重新算包围盒
      const scaledBox = new THREE.Box3().setFromObject(this.personModel);
      const personH = scaledBox.getSize(new THREE.Vector3()).y;

      // 地板世界 Y = 房屋 min.y（实测 -1.17）
      const floorY = this._houseBox ? this._houseBox.min.y : -1.17;
      // 脚底贴地：position.y = floorY - scaledBox.min.y
      // 初始站在房屋 XZ 中心
      const hb = this._houseBox;
      const initX = hb ? (hb.min.x + hb.max.x) / 2 : 0;
      const initZ = hb ? (hb.min.z + hb.max.z) / 2 : 0;
      this.personModel.position.set(initX, floorY - scaledBox.min.y, initZ);
      // 保存脚底世界 Y，供第一人称眼高计算用
      this._personFloorWorldY = floorY;
      this._personHeightWorld  = personH;

      this.scene.add(this.personModel);
      this.personAnimMixer = gltf.animations && gltf.animations.length
        ? new THREE.AnimationMixer(this.personModel)
        : null;
      if (this.personAnimMixer && gltf.animations.length) {
        this.personAnimMixer.clipAction(gltf.animations[0]).play();
      }
    });
  }

  // 注册房间悬停检测（将房间灯光位置投影到屏幕，判断鼠标距离）
  setupRoomHover(onHover, onLeave) {
    if (!this.container) return;
    this._roomHoverHandler = (e) => {
      if (!this.roomLights || !this.camera || !this.renderer) return;
      const rect = this.container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const w = rect.width;
      const h = rect.height;

      let closest = null;
      let closestDist = Infinity;
      this.roomLights.forEach((room) => {
        if (!room.light) return;
        const pos = room.light.position.clone().project(this.camera);
        const sx = (pos.x * 0.5 + 0.5) * w;
        const sy = (1 - (pos.y * 0.5 + 0.5)) * h;
        if (pos.z > 1) return; // 在相机背后
        const threshold = Math.min(w, h) * 0.12;
        const dist = Math.sqrt((mx - sx) ** 2 + (my - sy) ** 2);
        if (dist < threshold && dist < closestDist) {
          closestDist = dist;
          closest = { room, sx, sy };
        }
      });

      if (closest) {
        this.container.style.cursor = 'pointer';
        onHover({
          key: closest.room.key,
          label: closest.room.label,
          x: closest.sx,
          y: closest.sy - 60,
        });
      } else {
        this.container.style.cursor = '';
        onLeave();
      }
    };
    this.container.addEventListener('mousemove', this._roomHoverHandler);
  }

  // 聚焦到指定房间（平滑动画飞行到房间正上方俯视）
  focusRoom(key) {
    if (!this.camera || !this.controls || !this.roomLights) return;
    const room = this.roomLights.find((r) => r.key === key);
    if (!room) return;

    // 目标：在房间 XZ 中心正上方，高度 = 房屋高度 * 3（局部俯视）
    const houseH = this._houseBox ? this._houseBox.size.y : 2.34;
    const camHeight = houseH * 3.5;
    const targetX = room.x;
    const targetZ = room.z;

    const fromPos    = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const toPos      = new THREE.Vector3(targetX, camHeight, targetZ);
    const toTarget   = new THREE.Vector3(targetX, 0, targetZ);

    const duration = 600; // ms
    const startTime = performance.now();

    const animate = (now) => {
      const t = Math.min((now - startTime) / duration, 1);
      // ease-out cubic
      const e = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(fromPos, toPos, e);
      this.controls.target.lerpVectors(fromTarget, toTarget, e);
      this.camera.lookAt(this.controls.target);
      this.controls.update();
      if (t < 1) requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);

    // 聚焦后设为俯视模式，限制极角
    this.cameraViewMode = 'top';
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = Math.PI * 0.45;
  }

  // 切换俯视 / 正视视角
  switchCameraView() {
    if (!this.camera || !this.controls) return;
    this.cameraViewMode = this.cameraViewMode === 'top' ? 'front' : 'top';
    const distTop   = this._cameraDistTop   ?? 25;
    const distFront = this._cameraDistFront ?? 14;
    this.controls.target.set(0, 0, 0);
    if (this.cameraViewMode === 'top') {
      this.camera.position.set(0, distTop, 0);
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = Math.PI * 0.45;
    } else {
      // 正视：斜45°从右前上方俯视，展示房间全貌
      this.camera.position.set(distFront * 0.7, distTop * 0.75, distFront * 0.7);
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = Math.PI;
    }
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld(true);
    this.controls.update();
  }

  // 清除模型数据
  onClearModelData() {
    if (this._fpMode) this.exitFirstPerson();
    cancelAnimationFrame(this.rotationAnimationFrame);
    cancelAnimationFrame(this.renderAnimation);
    cancelAnimationFrame(this.animationFrame);
    this.container.removeEventListener("click", this.onMouseClickListener);
    this.container.removeEventListener("mousedown", this.onMouseDownListener);
    this.container.removeEventListener("mousemove", this.onMouseMoveListener);
    if (this._roomHoverHandler) {
      this.container.removeEventListener("mousemove", this._roomHoverHandler);
      this._roomHoverHandler = null;
    }
    window.removeEventListener("resize", this.onWindowResizesListener);
    this.scene.traverse((v) => {
      if (v.type === "Mesh") {
        v.geometry.dispose();
        v.material.dispose();
      }
    });
    // 清理 CSS2D 标签
    if (this._roomLabels) {
      this._roomLabels.forEach((l) => { if (l.element && l.element.parentNode) l.element.parentNode.removeChild(l.element); });
      this._roomLabels = null;
    }
    if (this.labelRenderer) {
      if (this.labelRenderer.domElement && this.labelRenderer.domElement.parentNode) {
        this.labelRenderer.domElement.parentNode.removeChild(this.labelRenderer.domElement);
      }
      this.labelRenderer = null;
    }
    this.scene.clear();
    this.renderer.clear();
    this.container = null;
    // 相机
    this.camera = null;
    // 场景
    this.scene = null;
    //渲染器
    this.renderer = null;
    // 控制器
    this.controls = null;
    // 模型
    this.model = null;
    // 小人模型
    if (this.personAnimMixer) { this.personAnimMixer.stopAllAction(); this.personAnimMixer = null; }
    this.personModel = null;
    //文件加载器类型
    this.fileLoaderMap = null;
    //模型动画列表
    this.modelAnimation = null;
    //模型动画对象
    this.animationMixer = null;
    this.animationColock = null;
    //动画帧
    this.animationFrame = null;
    // 轴动画帧
    this.rotationAnimationFrame = null;
    // 动画构造器
    this.animateClipAction = null;
    // 动画循环方式枚举
    this.loopMap = null;
    // 模型骨架
    this.skeletonHelper = null;
    // 网格辅助线
    this.gridHelper = null;
    // 坐标轴辅助线
    this.axesHelper = null;
    // 环境光
    this.ambientLight = null;
    //平行光
    this.directionalLight = null;
    // 平行光辅助线
    this.directionalLightHelper = null;
    // 点光源
    this.pointLight = null;
    //点光源辅助线
    this.pointLightHelper = null;
    //聚光灯
    this.spotLight = null;
    //聚光灯辅助线
    this.spotLightHelper = null;
    //模型平面
    this.planeGeometry = null;
    //模型材质列表
    this.modelMaterialList = null;
    // 效果合成器
    this.effectComposer = null;
    this.outlinePass = null;
    this.warnOutlinePass = null;
    // 动画渲染器
    this.renderAnimation = null;
    // 碰撞检测
    this.raycaster == null;
    // 鼠标位置
    this.mouse = null;
    // 模型自带贴图
    this.modelTextureMap = null;
    // 辉光效果合成器
    this.glowComposer = null;
    // 辉光渲染器
    this.unrealBloomPass = null;
    // 需要辉光的材质
    this.glowMaterialList = null;
    this.materials = null;
    // 拖拽对象控制器
    this.dragControls = null;
    // 是否显示材质标签
    this.hoverMeshTag = null;
  }
}
export default renderModel;
