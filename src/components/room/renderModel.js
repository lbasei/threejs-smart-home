/* eslint-disable no-debugger */
/* eslint-disable no-unused-vars */
/* eslint-disable no-async-promise-executor */
import * as THREE from "three"; //导入整个 three.js核心库
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls"; //导入控制器模块，轨道控制器
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader"; //导入GLTF模块，模型解析器,根据文件格式来定
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader";
import { DRACO_DECODER_URL } from "../../config/dracoDecoderPath.js";
// import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader'
// import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
// import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter'
import { DragControls } from "three/examples/jsm/controls/DragControls";
import { PMREMGenerator } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import { vertexShader, fragmentShader, MODEL_DECOMPOSE } from "./constant.js";

/** 风格更改.md：墙体在 opaque（地板/家具）之后绘制；轮廓线最后 */
const WALL_GLASS_RENDER_ORDER = 10;
const WALL_EDGE_RENDER_ORDER = 1000;

function configureSSAOPassForCamera(ssaoPass, camera) {
  if (!ssaoPass || !camera) return;
  const p = camera.isPerspectiveCamera ? 1 : 0;
  if (ssaoPass.ssaoMaterial && ssaoPass.ssaoMaterial.defines) {
    ssaoPass.ssaoMaterial.defines.PERSPECTIVE_CAMERA = p;
    ssaoPass.ssaoMaterial.needsUpdate = true;
  }
  if (ssaoPass.depthRenderMaterial && ssaoPass.depthRenderMaterial.defines) {
    ssaoPass.depthRenderMaterial.defines.PERSPECTIVE_CAMERA = p;
    ssaoPass.depthRenderMaterial.needsUpdate = true;
  }
}

function upgradeSSAOSampleCount(ssaoPass, sampleCount) {
  if (!ssaoPass || !sampleCount || sampleCount < 2) return;
  const n = sampleCount;
  ssaoPass.kernelSize = n;
  ssaoPass.kernel = [];
  ssaoPass.generateSampleKernel(n);
  if (ssaoPass.ssaoMaterial && ssaoPass.ssaoMaterial.defines) {
    ssaoPass.ssaoMaterial.defines.KERNEL_SIZE = n;
  }
  const u = ssaoPass.ssaoMaterial && ssaoPass.ssaoMaterial.uniforms;
  const ku = u && (u.kernel || u["kernel"]);
  if (ku) ku.value = ssaoPass.kernel;
  if (ssaoPass.ssaoMaterial) ssaoPass.ssaoMaterial.needsUpdate = true;
}

/** 风格更改.md §4：纯黑背景，突出玻璃高光边 */
function createSceneRadialBackgroundTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 4;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 4, 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 地面/顶面等不应做成透视玻璃，避免与墙体规则冲突 */
function isExcludedFrostedGlassMeshName(meshName) {
  if (!meshName) return false;
  const n = String(meshName).toLowerCase();
  return (
    n.indexOf("floor") !== -1 ||
    n.indexOf("ground") !== -1 ||
    n.indexOf("diban") !== -1 ||
    n.indexOf("dimian") !== -1 ||
    n.indexOf("地面") !== -1 ||
    n.indexOf("ceiling") !== -1 ||
    n.indexOf("顶") !== -1
  );
}

/** 与文档 “厚玻璃” 匹配的墙/窗等网格命名（不依赖仅 qiangti02） */
function isFrostedPhysicalGlassMeshName(meshName) {
  if (!meshName || isExcludedFrostedGlassMeshName(meshName)) return false;
  const n = String(meshName).toLowerCase();
  return (
    n.indexOf("qiangti") !== -1 ||
    n.indexOf("qiang") !== -1 ||
    n.indexOf("墙") !== -1 ||
    n.indexOf("chuang") !== -1 ||
    n.indexOf("窗") !== -1 ||
    n.indexOf("boli") !== -1 ||
    n.indexOf("glass") !== -1 ||
    n.indexOf("window") !== -1
  );
}

/**
 * 深度与排序（风格更改.md）：物理透射玻璃禁用深度写入，保留深度测试，避免旋转时「单向透视」。
 */
function applyFrostedGlassMaterialRenderRules(material) {
  if (!material) return;
  const list = Array.isArray(material) ? material : [material];
  list.forEach((mat) => {
    if (mat && mat.isMeshPhysicalMaterial) {
      mat.depthWrite = false;
      mat.depthTest = true;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = 2;
      mat.polygonOffsetUnits = 1;
      mat.blending = THREE.NormalBlending;
      if ("alphaHash" in mat) mat.alphaHash = false;
    }
  });
}

class renderModel {
  constructor(selector) {
    this.container = document.querySelector(selector);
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
    // 后期：SSAO
    this.ssaoPass;
    this.pmremGenerator;
    this.envBackgroundTexture;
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
    this.moodPointLights = [];
    this.hemiLight;
    this.fillDirectional;
  }
  init() {
    return new Promise(async (reslove, reject) => {
      //初始化渲染器
      this.initRender();
      //初始化相机
      this.initCamera();
      //初始化场景
      this.initScene();
      //初始化控制器，控制摄像头,控制器一定要在渲染器后
      this.initControls();
      // 创建辅助线
      // this.createHelper();
      // 创建灯光
      this.createLight();

      this.addEvenListMouseListener();

      // 添加物体模型 TODO：初始化时需要默认一个
      const load = await this.setModel({
        filePath: "/room/room2.glb",
        fileType: "glb",
        decomposeName: "transformers_3",
        position: {
          x: 0,
          z: 0,
          y: 0,
        },
      });
      //this.loadBoxRender();
      // 创建效果合成器
      this.createEffectComposer();
      //场景渲染
      this.sceneAnimation();
      reslove(load);
    });
  }

  // 监听事件
  addEvenListMouseListener() {
    // //监听场景大小改变，跳转渲染尺寸
    this.onWindowResizesListener = this.onWindowResizes.bind(this)
    window.addEventListener("resize", this.onWindowResizesListener)
    // 鼠标点击
    this.onMouseClickListener = this.onMouseClickModel.bind(this);
    this.container.addEventListener("click", this.onMouseClickListener);
    // 鼠标按下
    // this.onMouseDownListener = this.onMouseDownModel.bind(this);
    // this.container.addEventListener("mousedown", this.onMouseDownListener);
    // 鼠标移动
    this.onMouseMoveListener = this.onMouseMoveModel.bind(this)
    this.container.addEventListener('mousemove', this.onMouseMoveListener)
  }
  // 遍历模型的材质，找到名称匹配的材质
  findAndMoveMaterialPosition(materialName) {
    this.model.traverse((object) => {
      if (object.isMesh && object.name === materialName) {
        this.warnOutlinePass.selectedObjects = [object];
      }
    });
  }
	// 监听窗口变化
	onWindowResizes() {
		if (!this.container) return false
		const { clientHeight, clientWidth } = this.container
		//调整屏幕大小
		this.camera.aspect = clientWidth / clientHeight //摄像机宽高比例
		this.camera.updateProjectionMatrix() //相机更新矩阵，将3d内容投射到2d面上转换
		this.renderer.setSize(clientWidth, clientHeight)
		this.effectComposer.setSize(clientWidth, clientHeight)
		this.glowComposer.setSize(clientWidth, clientHeight)
		if (this.ssaoPass) {
			this.ssaoPass.setSize(clientWidth, clientHeight);
		}
	}
  // 模型点击事件
  onMouseClickModel(event) {
    var { clientHeight, clientWidth, offsetLeft, offsetTop } = this.container;
    if(document.querySelector("#dv-full-screen-container")) {
      const str = document.querySelector("#dv-full-screen-container").style.transform;
  
      const regex = /\((.*?)\)/; // 匹配括号中的内容
      const match = str.match(regex);
  
      const number = parseFloat(match[1]);
      clientHeight = clientHeight * number;
      
      clientWidth = clientWidth * number;
    }

    console.log('宽：'+ clientWidth +' 高：'+ clientHeight)
    this.mouse.x = ((event.clientX - offsetLeft) / clientWidth) * 2 - 1;
    this.mouse.y = -((event.clientY - offsetTop) / clientHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster
      .intersectObjects(this.scene.children)
      .filter((item) => item.object.isMesh);
    if (intersects.length > 0) {
      const intersectedObject = intersects[0].object;
      this.outlinePass.selectedObjects = [intersectedObject];
      
      if(intersectedObject.name.indexOf("Box") != -1 && intersectedObject.name.indexOf("Black_Metal_Plate") != -1){
        this.resetMaskModelPosition(intersectedObject)
      }
    } else {
      this.outlinePass.selectedObjects = [];
    }
  }

  resetMaskModelPosition(intersectedObject) {
      let intersectedObjectParent = intersectedObject.parent;
      if(intersectedObject.type != 'Group'){
        intersectedObjectParent = intersectedObject.parent;
        this.resetMaskModelPosition(intersectedObjectParent)
      }
      else{
        let {x,y,z}=intersectedObject.position;
        this.maskModel.position.set(x,3,z);
      }
  }

  // 鼠标选中材质
  onMouseDownModel() {
    const { clientHeight, clientWidth, offsetLeft, offsetTop } = this.container;
    this.mouse.x = ((event.clientX - offsetLeft) / clientWidth) * 2 - 1;
    this.mouse.y = -((event.clientY - offsetTop) / clientHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster
      .intersectObjects(this.scene.children)
      .filter((item) => item.object.isMesh);
    if (intersects.length > 0) {
      const intersectedObject = intersects[0].object;
      // 设置当前选中的材质
      this.outlinePass.selectedObjects = [intersectedObject];
    } else {
      this.outlinePass.selectedObjects = [];
    }
  }


	// 鼠标移入模型材质
	onMouseMoveModel(event) {
		const { clientHeight, clientWidth, offsetLeft, offsetTop } = this.container
		this.mouse.x = ((event.clientX - offsetLeft) / clientWidth) * 2 - 1
		this.mouse.y = -((event.clientY - offsetTop) / clientHeight) * 2 + 1
		this.raycaster.setFromCamera(this.mouse, this.camera)
		const intersects = this.raycaster.intersectObjects(this.scene.children).filter(item => item.object.isMesh && this.glowMaterialList.includes(item.object.name))
		if (intersects.length > 0) {
			const meshTxt = document.getElementById("mesh-txt");
			// 判断是否开启显示材质标签
			if (this.hoverMeshTag) {
				// 设置材质标签位置
				const intersectedObject = intersects[0].object
				meshTxt.innerHTML = intersectedObject.name
				meshTxt.style.display = "block";
				meshTxt.style.top = event.clientY - offsetTop + 'px';
				meshTxt.style.left = event.clientX - offsetLeft + 20 + 'px';
			}
			document.body.style.cursor = 'pointer'

		} else {
			const meshTxt = document.getElementById("mesh-txt");
			document.body.style.cursor = '';
			meshTxt.style.display = "none";

		}
	}

  loadBoxRender() {
    const geometry = new THREE.BoxGeometry(1.4, 2.7, 1.4); // 宽度、高度、深度

    const material = new THREE.MeshLambertMaterial({
      color: 0x004444,
      transparent: true,
      opacity: 0.5,
      side: THREE.BackSide, // 设置side属性为THREE.BackSide
    });

    const cube = new THREE.Mesh(geometry, material);
    cube.position.set(0, 0.9, 0);

    const edges = new THREE.EdgesGeometry(geometry);
    const edgesMaterial = new THREE.LineBasicMaterial({
      color: 0x00ffff,
    });
    const line = new THREE.LineSegments(edges, edgesMaterial);
    line.position.set(0, 0.9, 0);

    this.scene.add(cube);
    this.scene.add(line);
  }

  // 创建渲染器
  initRender() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      logarithmicDepthBuffer: true,
    });
    this.renderer.sortObjects = true;
    //设置屏幕像素比
    this.renderer.setPixelRatio(window.devicePixelRatio);
    //渲染的尺寸大小
    const { clientHeight, clientWidth } = this.container;
    this.renderer.setSize(clientWidth, clientHeight);
    // 风格更改.md §2：ACES + sRGB
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // this.renderer.setClearColor('#fff');
    this.container.appendChild(this.renderer.domElement);
  }

  // 创建相机
  initCamera() {
    const { clientHeight, clientWidth } = this.container;
    this.camera = new THREE.PerspectiveCamera(
      45,
      clientWidth / clientHeight,
      0.08,
      200
    );
  }

  /**
   * IBL：必须用 PMREM 处理后的环境贴图赋给 `scene.environment`，
   * 不能直接把普通 2D 图同时当 background+environment，否则物理材质缺少正确反射、易显死白。
   * 若 `/vm/view-2.png` 为等距柱状全景图且可加载，则优先使用；失败则回退到 RoomEnvironment。
   */
  setupIBL() {
    if (!this.scene || !this.renderer) return;
    this.pmremGenerator = new PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    const disposeSceneEnv = () => {
      if (this.scene.environment) {
        this.scene.environment.dispose();
        this.scene.environment = null;
      }
    };

    const applyRoomFallback = () => {
      disposeSceneEnv();
      const roomEnv = new RoomEnvironment(this.renderer);
      /** fromScene 的 σ 过大会使 PMREM 内 blur sample 超过 20（r170+），与室内页相同风险 */
      this.scene.environment = this.pmremGenerator.fromScene(roomEnv, 0).texture;
      roomEnv.traverse((obj) => {
        if (obj.isMesh) {
          obj.geometry?.dispose();
          const mats = obj.material
            ? Array.isArray(obj.material)
              ? obj.material
              : [obj.material]
            : [];
          mats.forEach((m) => m?.dispose());
        }
      });
    };

    /** 先同步生成 PMREM，避免首帧无 environment；全景图加载成功后再替换 */
    applyRoomFallback();

    new THREE.TextureLoader().load(
      "/vm/view-2.png",
      (tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        disposeSceneEnv();
        this.scene.environment = this.pmremGenerator.fromEquirectangular(tex).texture;
        tex.dispose();
      },
      undefined,
      () => {
        if (!this.scene.environment) applyRoomFallback();
      }
    );
  }

  // 创建场景
  initScene() {
    this.scene = new THREE.Scene();
    this.envBackgroundTexture = createSceneRadialBackgroundTexture();
    this.scene.background = this.envBackgroundTexture;
    this.setupIBL();
  }

  // 创建控制器
  initControls() {
    let controls = new OrbitControls(this.camera, this.renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.7;
    controls.enableZoom = true;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.5;
    controls.enablePan = true;

    let cameraStartPostion, cameraEndPostion;
    controls.addEventListener("start", () => {
      cameraStartPostion = this.camera.position.clone();
      controls.isClickLock = false;
    });

    controls.addEventListener("end", () => {
      console.log(this.camera.position);
      console.log(this.controls.target);
      cameraEndPostion = this.camera.position;
      const startXYZ = Object.values(cameraStartPostion).reduce(function (
        prev,
        curr
      ) {
        return prev + curr;
      });
      const endXYZ = Object.values(cameraEndPostion).reduce(function (
        prev,
        curr
      ) {
        return prev + curr;
      });
      if (Math.abs(endXYZ - startXYZ) < 0.1) {
        controls.isClickLock = false;
      } else {
        controls.isClickLock = true;
      }
      cameraStartPostion = null;
      cameraEndPostion = null;
    });
    this.controls = controls;
  }

  // 创建辅助线
  createHelper() {
    //网格辅助线
    // this.gridHelper = new THREE.GridHelper(
    //   4,
    //   10,
    //   "rgb(193,193,193)",
    //   "rgb(193,193,193)"
    // );
    // this.gridHelper.position.set(0, -0.59, -0.1);
    // this.gridHelper.visible = false;
    // this.scene.add(this.gridHelper);
    // // 坐标轴辅助线
    // this.axesHelper = new THREE.AxesHelper(2);
    // this.axesHelper.visible = true;
    // this.scene.add(this.axesHelper);
    // // 开启阴影
    // this.renderer.shadowMap.enabled = true;

    this.scene.add(new THREE.AxesHelper(100));
  }

  // 创建光源
  createLight() {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.008);
    this.scene.add(this.ambientLight);
    // 压低全局填充，让 IBL 高光与 SSAO 对比更干净
    this.hemiLight = new THREE.HemisphereLight(0x2a3a4a, 0x02060c, 0.022);
    this.hemiLight.position.set(0, 1, 0);
    this.scene.add(this.hemiLight);
    // 主向光仅补轮廓与地缝影子，不抢过暖点光与 IBL
    this.fillDirectional = new THREE.DirectionalLight(0xfff2e6, 0.32);
    this.fillDirectional.position.set(5.2, 12, 4.2);
    this.fillDirectional.castShadow = true;
    this.fillDirectional.shadow.mapSize.set(2048, 2048);
    this.fillDirectional.shadow.camera.near = 0.4;
    this.fillDirectional.shadow.camera.far = 32;
    this.fillDirectional.shadow.camera.left = -6;
    this.fillDirectional.shadow.camera.right = 6;
    this.fillDirectional.shadow.camera.top = 6;
    this.fillDirectional.shadow.camera.bottom = -5;
    this.fillDirectional.shadow.bias = -0.0001;
    this.fillDirectional.shadow.normalBias = 0.02;
    this.scene.add(this.fillDirectional);
  }

  // 创建效果合成器
  createEffectComposer() {
    const { clientHeight, clientWidth } = this.container;
    this.effectComposer = new EffectComposer(this.renderer);
    // 首通道：SSAO（风格更改.md §3：小半径 + pow 5 接触锐化）
    this.ssaoPass = new SSAOPass(this.scene, this.camera, clientWidth, clientHeight);
    configureSSAOPassForCamera(this.ssaoPass, this.camera);
    this.ssaoPass.kernelRadius = 20;
    this.ssaoPass.minDistance = 0.000015;
    this.ssaoPass.maxDistance = 0.14;
    this.ssaoPass.output = SSAOPass.OUTPUT.Default;
    upgradeSSAOSampleCount(this.ssaoPass, 96);
    const _blurFs = this.ssaoPass.blurMaterial.fragmentShader;
    if (
      _blurFs &&
      _blurFs.indexOf("result / ( 5.0 * 5.0 )") !== -1
    ) {
      this.ssaoPass.blurMaterial.fragmentShader = _blurFs.replace(
        "gl_FragColor = vec4( vec3( result / ( 5.0 * 5.0 ) ), 1.0 );",
        "float a = result / 25.0; a = pow( max( a, 0.0001 ), 5.0 ); gl_FragColor = vec4( vec3( a ), 1.0 );"
      );
      this.ssaoPass.blurMaterial.needsUpdate = true;
    }
    this.effectComposer.addPass(this.ssaoPass);
    this.outlinePass = new OutlinePass(
      new THREE.Vector2(clientWidth, clientHeight),
      this.scene,
      this.camera
    );
    this.outlinePass.visibleEdgeColor = new THREE.Color("#FF8C00"); // 可见边缘的颜色
    this.outlinePass.hiddenEdgeColor = new THREE.Color("#8a90f3"); // 不可见边缘的颜色
    this.outlinePass.edgeGlow = 2.0; // 发光强度
    //this.outlinePass.usePatternTexture = false // 是否使用纹理图案
    this.outlinePass.edgeThickness = 1; // 边缘浓度
    this.outlinePass.edgeStrength = 4; // 边缘的强度，值越高边框范围越大
    this.outlinePass.pulsePeriod = 0; // 闪烁频率，值越大频率越低
    this.effectComposer.addPass(this.outlinePass);

    this.warnOutlinePass = new OutlinePass(
      new THREE.Vector2(clientWidth, clientHeight),
      this.scene,
      this.camera
    );
    this.warnOutlinePass.visibleEdgeColor = new THREE.Color("#ff4545"); // 可见边缘的颜色
    this.warnOutlinePass.hiddenEdgeColor = new THREE.Color("#c05757"); // 不可见边缘的颜色
    this.warnOutlinePass.edgeGlow = 2.0; // 发光强度
    //this.outlinePass.usePatternTexture = false // 是否使用纹理图案
    this.warnOutlinePass.edgeThickness = 1; // 边缘浓度
    this.warnOutlinePass.edgeStrength = 4; // 边缘的强度，值越高边框范围越大
    this.warnOutlinePass.pulsePeriod = 2; // 闪烁频率，值越大频率越低
    this.effectComposer.addPass(this.warnOutlinePass);

    let effectFXAA = new ShaderPass(FXAAShader);
    const pixelRatio = this.renderer.getPixelRatio();
    effectFXAA.uniforms.resolution.value.set(
      1 / (clientWidth * pixelRatio),
      1 / (clientHeight * pixelRatio)
    );
    effectFXAA.renderToScreen = true;
    effectFXAA.needsSwap = true;
    this.effectComposer.addPass(effectFXAA);

    //创建辉光效果
    /** 风格更改.md §2：Bloom 近乎关闭，保留锐利轮廓 */
    this.unrealBloomPass = new UnrealBloomPass(
      new THREE.Vector2(clientWidth, clientHeight),
      0.02,
      0.12,
      0.85
    );
    this.unrealBloomPass.threshold = 1.92;
    this.unrealBloomPass.strength = 0.02;
    this.unrealBloomPass.radius = 0.12;
    this.unrealBloomPass.renderToScreen = false;
    // 辉光合成器
    this.glowComposer = new EffectComposer(this.renderer);
    this.glowComposer.renderToScreen = false;
    this.glowComposer.addPass(new RenderPass(this.scene, this.camera));
    this.glowComposer.addPass(this.unrealBloomPass);
    // 着色器
    let shaderPass = new ShaderPass(
      new THREE.ShaderMaterial({
        uniforms: {
          baseTexture: { value: null },
          bloomTexture: { value: this.glowComposer.renderTarget2.texture },
          tDiffuse: {
            value: null,
          },
        },
        vertexShader,
        fragmentShader,
        defines: {},
      }),
      "baseTexture"
    );

    shaderPass.renderToScreen = true;
    shaderPass.needsSwap = true;
    this.effectComposer.addPass(shaderPass);
  }

  async loadMultipleModels() {
    return new Promise(async (resolve, reject) => {
      const models = [];
      let position = {
        x: 0,
        z: 0,
        y: 0,
      };

      for (let i = 0; i < 5; i++) {
        const model = await this.setModel({
          filePath: "/vm/server_racking_system.glb",
          fileType: "glb",
          decomposeName: "transformers_3",
          position: position,
        });
  
        models.push(model);

        // 每五个为一行，超过五个后重置 x 和增加 y
        if ((i + 1) % 5 === 0) {
          position.x = 0;
          position.z += 3;
        } else {
          position.x += 1.1;
        }
      }
      resolve(true);
    });
  }

  // 加载模型
  setModel({ filePath, fileType, scale, map, position, decomposeName }) {
    return new Promise((resolve, reject) => {
      const loader = this.fileLoaderMap[fileType];
      if (["glb", "gltf"].includes(fileType)) {
        const dracoLoader = new DRACOLoader();
        dracoLoader.setDecoderPath(DRACO_DECODER_URL);
        loader.setDRACOLoader(dracoLoader);
      }
      loader.load(
        filePath,
        (result) => {
          switch (fileType) {
            case "glb":
              this.model = result.scene;
              this.model.traverse((child) => {
                if (child.isPointLight) {
                  child.color.set("#ffaa44");
                  child.intensity = Math.max(child.intensity, 1.2);
                  child.decay = 2;
                }
              });
              this.skeletonHelper = new THREE.SkeletonHelper(result.scene);
              this.modelAnimation = result.animations || [];
              break;
            case "fbx":
              this.model = result;
              break;
            case "gltf":
              this.model = result.scene;
              this.skeletonHelper = new THREE.SkeletonHelper(result.scene);
              this.modelAnimation = result.animations || [];
              break;
            case "obj":
              this.model = result;
              this.skeletonHelper = new THREE.SkeletonHelper(result);
              this.modelAnimation = result.animations || [];
              break;
            default:
              break;
          }
          this.model.decomposeName = decomposeName;
          this.getModelMeaterialList(map);
          this.setModelPositionSize();
          //设置模型大小
          if (scale) {
            this.model.scale.set(scale, scale, scale);
          }
          //设置模型位置
          //   this.model.position.set(0, 0, 0);
          if (position) {
            const { x, y, z } = position;
            this.model.position.set(x, y, z);
          }



          this.skeletonHelper.visible = false;
          this.scene.add(this.skeletonHelper);
          // 需要辉光的材质
          this.glowMaterialList = this.modelMaterialList.map((v) => v.name);
          this.scene.add(this.model);

          resolve(true);
        },
        (xhr) => {
          this.modelProgressCallback(xhr.loaded);
        },
        (err) => {
          console.log(err);
          reject();
        }
      );
    });
  }

  /**
   * @describe 材质模块方法
   * @function getModelMeaterialList 获取当前模型材质
   * @function setModelPositionSize 设置模型定位缩放大小
   * @function getModelMaps 获取模型自带贴图
   * @function onSetModelMaterial 设置材质属性（网格,透明度，颜色，深度写入）
   * @function onSetModelMap 设置模型贴图（模型自带）
   * @function onSetSystemModelMap 设置模型贴图（系统贴图）
   * @function onChangeModelMeaterial 选择材质
   * @function onMouseDownModel 鼠标选中材质
   * @function onGetEditMeshList 获取最新材质信息列表
   */
  // 获取当前模型材质
  getModelMeaterialList(map) {
    const isMap = map ? true : false;
    this.modelMaterialList = [];
    this.modelTextureMap = [];
    let i = 0;
    this.model.traverse((v) => {
      const { uuid } = v;
      if (v.isMesh) {
        v.castShadow = true;
        v.receiveShadow = true;
        v.frustumCulled = false;
        i++;
        if (v.material) {
          const origMaterials = Array.isArray(v.material)
            ? v.material
            : [v.material];
          const { name, color, map } = origMaterials[0];
          const buildMaterial = (m) => {
            if (isFrostedPhysicalGlassMeshName(v.name)) {
              return new THREE.MeshPhysicalMaterial({
                name: m.name || name,
                map: m.map,
                color: new THREE.Color(0xffffff),
                metalness: 0,
                roughness: 0,
                transmission: 1.0,
                thickness: 0.01,
                ior: 1.5,
                opacity: 1,
                transparent: true,
                attenuationDistance: 20.0,
                attenuationColor: new THREE.Color("#ffffff"),
                side: THREE.DoubleSide,
                envMapIntensity: 2.5,
                specularIntensity: 2.0,
                clearcoat: 0,
                clearcoatRoughness: 0,
                depthWrite: false,
                depthTest: true,
                polygonOffset: true,
                polygonOffsetFactor: 2,
                polygonOffsetUnits: 1,
              });
            }
            return new THREE.MeshStandardMaterial({
              map: m.map,
              transparent: !!m.transparent,
              color: m.color,
              name: m.name,
              metalness: 0.12,
              roughness: 0.78,
              envMapIntensity: 0.95,
              depthWrite: true,
              depthTest: true,
            });
          };
          v.material = Array.isArray(v.material)
            ? origMaterials.map((m) => buildMaterial(m))
            : buildMaterial(v.material);
          if (isFrostedPhysicalGlassMeshName(v.name)) {
            v.renderOrder = WALL_GLASS_RENDER_ORDER;
            applyFrostedGlassMaterialRenderRules(v.material);
          } else {
            v.renderOrder = 0;
          }
          this.modelMaterialList.push(v);
          const { url, mapId } = this.getModelMaps(origMaterials, uuid);
          const mesh = {
            meshName: v.name,
            material: v.material,
            url,
            mapId: mapId + "_" + i,
          };
          v.mapId = mapId + "_" + i;
          this.modelTextureMap.push(mesh);
        }
        // 部分模型本身没有贴图需 要单独处理
        if (v.material && isMap) {
          const mapTexture = new THREE.TextureLoader().load(map);
          const firstM = Array.isArray(v.material) ? v.material[0] : v.material;
          const { color, name } = firstM;
          v.material = new THREE.MeshStandardMaterial({
            map: mapTexture,
            name,
            transparent: true,
            color,
          });
          v.mapId = uuid + "_" + i;
          this.modelTextureMap = [
            {
              meshName: v.name,
              material: v.material,
              url: map,
              mapId: uuid + "_" + i,
            },
          ];
        }
      }
    });
    this.attachWallEdgeOutlines();
  }

  /**
   * MD：墙体极细白边线，增强几何厚度感；须 depthWrite=false、高于玻璃的 renderOrder，避免与透射深度冲突。
   */
  attachWallEdgeOutlines() {
    if (!this.model) return;
    this.model.traverse((v) => {
      if (!v.isMesh || !v.geometry) return;
      if (!isFrostedPhysicalGlassMeshName(v.name)) return;
      if (v.userData._wallEdgeAttached) return;
      const edgeGeo = new THREE.EdgesGeometry(v.geometry, 20);
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        depthTest: true,
      });
      const wire = new THREE.LineSegments(edgeGeo, edgeMat);
      wire.renderOrder = WALL_EDGE_RENDER_ORDER;
      v.add(wire);
      v.userData._wallEdgeAttached = true;
    });
  }
  // 设置模型定位缩放大小
  setModelPositionSize() {
    this.model.updateMatrixWorld();
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // 计算缩放比例
    const maxSize = Math.max(size.x, size.y, size.z);
    const targetSize = 2.5; // 目标大小
    const scale = targetSize / (maxSize > 1 ? maxSize : 0.5);
    this.model.scale.set(scale, scale, scale);
    this.model.updateMatrixWorld();
    const worldBox = new THREE.Box3().setFromObject(this.model);
    const wsize = worldBox.getSize(new THREE.Vector3());
    const wcenter = worldBox.getCenter(new THREE.Vector3());
    // 设置控制器最小缩放值
    this.controls.maxDistance = wsize.length() * 10;
    // 设置相机位置
    this.camera.position.set(0, 2, 6);
    // 设置相机坐标系
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();

    if (this.moodPointLights && this.moodPointLights.length) {
      this.moodPointLights.forEach((l) => {
        this.scene.remove(l);
        if (typeof l.dispose === "function") l.dispose();
      });
    }
    this.moodPointLights = [];
    const yRoom = wcenter.y + wsize.y * 0.35;
    let warmIdx = 0;
    const addWarm = (x, y, z) => {
      const pl = new THREE.PointLight(0xffaa44, 1.65, 16, 2);
      pl.position.set(x, y, z);
      if (warmIdx === 0) {
        pl.castShadow = true;
        pl.shadow.mapSize.set(1024, 1024);
        pl.shadow.bias = -0.0001;
        pl.shadow.normalBias = 0.02;
        pl.shadow.camera.near = 0.1;
        pl.shadow.camera.far = 20;
      }
      warmIdx += 1;
      this.scene.add(pl);
      this.moodPointLights.push(pl);
    };
    // 中上区 + 四角略偏，让 “点亮” 区域更有层次
    addWarm(
      wcenter.x - wsize.x * 0.22,
      wcenter.y + wsize.y * 0.42,
      wcenter.z
    );
    addWarm(
      wcenter.x + wsize.x * 0.22,
      wcenter.y + wsize.y * 0.42,
      wcenter.z
    );
    addWarm(wcenter.x, wcenter.y + wsize.y * 0.38, wcenter.z - wsize.z * 0.2);
    addWarm(wcenter.x, yRoom, wcenter.z + wsize.z * 0.15);
  }

  // 获取模型自带贴图
  getModelMaps(materials, uuid) {
    let textureMap = {};
    materials.forEach((texture) => {
      if (texture.map && texture.map.image) {
        const canvas = document.createElement("canvas");
        const { width, height } = texture.map.image;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.drawImage(texture.map.image, 0, 0);
        textureMap = {
          url: canvas.toDataURL("image/png"),
          mapId: texture.uuid,
        };
      }
    });
    return textureMap;
  }

  // 设置辉光效果
  onSetUnrealBloomPass() {
    this.unrealBloomPass.threshold = 1.92;
    this.unrealBloomPass.strength = 0.02;
    this.unrealBloomPass.radius = 0.12;
    this.renderer.toneMappingExposure = 1.08;
  }

  // 更新场景
  sceneAnimation() {
    //this.renderer.render(this.scene, this.camera);

    this.renderAnimation = requestAnimationFrame(() => this.sceneAnimation());
    this.controls.update();
    //将不需要处理辉光的材质进行存储备份
    this.scene.traverse((v) => {
      if (v instanceof THREE.Scene) {
        this.materials.scene = v.background;
        v.background = null;
      }
      if (v.isLineSegments) {
        v.userData._edgeHiddenForBloom = v.visible;
        v.visible = false;
      }
      if (!this.glowMaterialList.includes(v.name) && v.isMesh) {
        this.materials[v.uuid] = v.material;
        v.material = new THREE.MeshBasicMaterial({ color: "black" });
      }
    });
    this.glowComposer.render();
    // 在辉光渲染器执行完之后在恢复材质原效果
    this.scene.traverse((v) => {
      if (this.materials[v.uuid]) {
        v.material = this.materials[v.uuid];
        delete this.materials[v.uuid];
      }
      if (v.isLineSegments && "userData" in v) {
        if (v.userData._edgeHiddenForBloom !== undefined) {
          v.visible = v.userData._edgeHiddenForBloom;
          delete v.userData._edgeHiddenForBloom;
        }
      }
      if (v instanceof THREE.Scene) {
        v.background = this.materials.scene;
        delete this.materials.scene;
      }
    });
    this.effectComposer.render();
  }

  // 设置模型轴动画
  onSetRotation(config) {
    const { rotationVisible, rotationType, rotationSpeed } = config;
    if (rotationVisible) {
      cancelAnimationFrame(this.rotationAnimationFrame);
      this.rotationAnimationFun(rotationType, rotationSpeed);
    } else {
      cancelAnimationFrame(this.rotationAnimationFrame);
      this.maskModel.rotation.set(0, 0, 0);
    }
  }

  // 设置轴动画类型
  onSetRotationType(config) {
    const { rotationType, rotationSpeed } = config;
    this.maskModel.rotation.set(0, 0, 0);
    cancelAnimationFrame(this.rotationAnimationFrame);
    this.rotationAnimationFun(rotationType, rotationSpeed);
  }

  // 轴动画帧
  rotationAnimationFun(rotationType, rotationSpeed) {
    this.rotationAnimationFrame = requestAnimationFrame(() =>
      this.rotationAnimationFun(rotationType, rotationSpeed)
    );
    this.maskModel.rotation[rotationType] += rotationSpeed / 50;
  }

  // 清除模型数据
  onClearModelData() {
    cancelAnimationFrame(this.rotationAnimationFrame);
    cancelAnimationFrame(this.renderAnimation);
    cancelAnimationFrame(this.animationFrame);
    this.container.removeEventListener("click", this.onMouseClickListener);
    this.container.removeEventListener("mousedown", this.onMouseDownListener);
    this.container.removeEventListener("mousemove", this.onMouseMoveListener);
    window.removeEventListener("resize", this.onWindowResizesListener);
    if (this.moodPointLights) {
      this.moodPointLights.forEach((l) => {
        if (this.scene) this.scene.remove(l);
        if (typeof l.dispose === "function") l.dispose();
      });
      this.moodPointLights = [];
    }
    if (this.envBackgroundTexture) {
      this.envBackgroundTexture.dispose();
      this.envBackgroundTexture = null;
    }
    if (this.scene && this.scene.environment) {
      this.scene.environment.dispose();
    }
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;
    }
    if (this.ssaoPass) {
      this.ssaoPass.dispose();
      this.ssaoPass = null;
    }
    this.scene.traverse((v) => {
      if (v.isLineSegments) {
        v.geometry?.dispose();
        const m = v.material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => x?.dispose());
      } else if (v.type === "Mesh") {
        v.geometry?.dispose();
        const m = v.material;
        if (m) {
          (Array.isArray(m) ? m : [m]).forEach((x) => x?.dispose());
        }
      }
    });
    this.scene.clear();
    this.renderer.clear();
    this.container = null;
    // 相机
    this.camera = null;
    // 场景
    this.scene = null;
    this.ambientLight = null;
    this.hemiLight = null;
    this.fillDirectional = null;
    //渲染器
    this.renderer = null;
    // 控制器
    this.controls = null;
    // 模型
    this.model = null;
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
