<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-16 17:12:24
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-10-17 15:05:30
-->
<template>
  <div ref="screenDom" id="container" class="canvas-container"></div>
</template>

<script>
// 导入 Three.js以及相关需要用的部分
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader";
// 引入UnrealBloomPass通道
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { vertexShader, fragmentShader } from "./constant.js";

let scene, camera, renderer, controls;
let effectComposer, outlinePass, unrealBloomPass, glowComposer;
export default {
  name: "single-model",
  data() {
    return {};
  },
  // 页面渲染完毕之后，启用方法
  mounted() {
    this.init();
  },
  methods: {
    init() {
      scene = new THREE.Scene();
      let screenDom = this.$refs.screenDom;
      camera = new THREE.PerspectiveCamera(
        75,
        screenDom.clientWidth / screenDom.clientHeight,
        0.1,
        1000
      );
      camera.position.set(1, 1.5, 6);
      //创建渲染器
      renderer = new THREE.WebGL1Renderer({ antialias: true });
      renderer.setSize(screenDom.clientWidth, screenDom.clientHeight);
      screenDom.appendChild(renderer.domElement);
      // 创建辅助坐标轴
      let axes = new THREE.AxesHelper(5);
      scene.add(axes);
      //添加控制器
      this.initOrbitControls();
      renderer.render(scene, camera);

      //添加模型
      let gltfLoader = new GLTFLoader();
      let dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath("draco/");
      gltfLoader.setDRACOLoader(dracoLoader);
      gltfLoader.load("/vm/server_racking_system.glb", (glb) => {
        let model = glb.scene;
        let allModel = model.children[0].children[0].children[0].children[0];
        allModel.children.forEach((subChild) => {
          subChild.children.forEach((v) => {
            if (v.isMesh && v.material) {
              if (
                v.name.indexOf("Ribbon Cable") != -1 ||
                v.name.indexOf("Rack_handles") != -1 ||
                (v.name.indexOf("Line") != -1 &&
                v.name.indexOf("Blue Plastic") != -1) ||
                (v.name.indexOf("Rectangle") != -1 &&
                v.name.indexOf("blue light") != -1) ||
                (v.name.indexOf("Rectangle") != -1 &&
                v.name.indexOf("Default_0") != -1)
              ) {
                debugger;
              }
            }
          });
        });
        scene.add(model);
      });
      //添加直线光
      let light1 = new THREE.DirectionalLight(0xffffff, 1);
      light1.position.set(0, 10, 10);
      let light2 = new THREE.DirectionalLight(0xffffff, 1);
      light2.position.set(0, 10, -10);
      let light3 = new THREE.DirectionalLight(0xffffff, 1);
      light3.position.set(10, 10, 10);
      scene.add(light1);
      scene.add(light2);
      scene.add(light3);

      //添加聚光灯
      // const spotlight = new THREE.SpotLight(0xffffff); // 传入聚光灯的颜色
      // spotlight.position.set(0, 10, 0); // 设置聚光灯的位置为(0, 10, 0)
      // spotlight.angle = Math.PI / 4; // 设置聚光灯的光束角度为45度
      // spotlight.distance = 200; // 设置聚光灯的照射距离为200
      // // 其他属性的设置，如聚光灯的强度、衰减等，可以根据需求进行调整
      // scene.add(spotlight); // 将聚光灯对象添加到场景中

      //初始化底部背景1
      const texture = new THREE.TextureLoader();
      // const circlePoint = texture.load("/vm/circle-point.png");
      // let plane = new THREE.PlaneBufferGeometry(20, 20);
      // let material = new THREE.MeshPhongMaterial({
      //   color: 0x00ffff,
      //   map: circlePoint,
      //   transparent: true,
      //   opacity: 1,
      //   // depthTest: false,
      // });
      // let mesh = new THREE.Mesh(plane, material);
      // mesh.rotation.x = -Math.PI / 2; // 绕x轴旋转-90度
      // mesh.rotation.y = 0; // 绕y轴旋转0度
      // mesh.rotation.z = 0; // 绕z轴旋转0度
      // mesh.position.set(0, 0, 0);

      // scene.add(mesh);

      //初始化底部背景2
      // const sceneBg = texture.load('/vm/scene-bg2.png');
      // let plane2 = new THREE.PlaneBufferGeometry(30, 30);
      // let material2 = new THREE.MeshPhongMaterial({
      //   // color: 0x061920,
      //   color: 0xffffff,
      //   map: sceneBg,
      //   transparent: true,
      //   opacity: 1,
      //   depthTest: true,
      // });

      // let mesh2 = new THREE.Mesh(plane2, material2);
      // mesh2.rotation.x = -Math.PI / 2; // 绕x轴旋转-90度
      // mesh2.rotation.y = 0; // 绕y轴旋转0度
      // mesh2.rotation.z = 0; // 绕z轴旋转0度
      // mesh2.position.set(0, -0.01, 0);
      // scene.add(mesh2);

      const texture2 = texture.load("/vm/view-1.png");
      texture2.mapping = THREE.EquirectangularReflectionMapping;
      scene.background = texture2;
      scene.environment = texture2;

      function render() {
        renderer.render(scene, camera);

        /********** 更新效果组合器一定要在渲染器更新后，否则通道无法产生效果************/
        requestAnimationFrame(render);

        glowComposer.render()
        
      }

      // 创建效果合成器
      this.createEffectComposer();
      unrealBloomPass.threshold = 0.05
			unrealBloomPass.strength = 1.2
			unrealBloomPass.radius = 1
			renderer.toneMappingExposure = 2.59
      render();
    },
    initOrbitControls() {
      //（this.renderer.domElement）作为参数传递给构造函数。这样摄像机控制器就能够对摄像机进行控制，并根据鼠标和触摸事件在渲染器元素上进行交互操作
      controls = new OrbitControls(camera, renderer.domElement);
      //启用了阻尼效果。启用阻尼后，摄像机运动将具有平滑的过渡，而不是立即停止
      controls.enableDamping = true;
      controls.dampingFactor = 0.7;
      //用户使用鼠标滚轮或触摸手势在指定的渲染器元素上进行缩放操作，从而对场景进行更近或更远的展示
      controls.enableZoom = true;
      //禁用自动旋转功能。自动旋转可以使摄像机在没有用户操作的情况下自动绕着目标旋转
      controls.autoRotate = false;
      //当 autoRotate 启用时，摄像机将以每秒 0.5 圈的速度进行自动旋转
      controls.autoRotateSpeed = 0.5;
      //允许用户通过鼠标拖拽或触摸手势在渲染器元素上进行平移操作，从而沿着 XY 平面移动摄像机位置
      controls.enablePan = true;
      //用于暂存摄像机的起始位置和结束位置，以便在摄像机控制器的交互事件中使用
      let cameraStartPostion, cameraEndPostion;
      controls.addEventListener("start", () => {
        cameraStartPostion = camera.position.clone();
        controls.isClickLock = false;
      });

      controls.addEventListener("end", () => {
        cameraEndPostion = camera.position;
        // console.log(controls.target);
        // console.log(this.camera.position);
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
    },
    // 创建效果合成器
    createEffectComposer() {
      const { clientHeight, clientWidth } = this.$refs.screenDom;
      effectComposer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);
      effectComposer.addPass(renderPass);
      outlinePass = new OutlinePass(
        new THREE.Vector2(clientWidth, clientHeight),
        scene,
        camera
      );
      outlinePass.visibleEdgeColor = new THREE.Color("#FF8C00"); // 可见边缘的颜色
      outlinePass.hiddenEdgeColor = new THREE.Color("#8a90f3"); // 不可见边缘的颜色
      outlinePass.edgeGlow = 2.0; // 发光强度
      outlinePass.edgeThickness = 1; // 边缘浓度
      outlinePass.edgeStrength = 4; // 边缘的强度，值越高边框范围越大
      outlinePass.pulsePeriod = 100; // 闪烁频率，值越大频率越低
      effectComposer.addPass(outlinePass);

      let effectFXAA = new ShaderPass(FXAAShader);
      const pixelRatio = renderer.getPixelRatio();
      effectFXAA.uniforms.resolution.value.set(
        1 / (clientWidth * pixelRatio),
        1 / (clientHeight * pixelRatio)
      );
      effectFXAA.renderToScreen = true;
      effectFXAA.needsSwap = true;
      effectComposer.addPass(effectFXAA);

      //创建辉光效果
      unrealBloomPass = new UnrealBloomPass(
        new THREE.Vector2(clientWidth, clientHeight),
        0,
        0,
        0
      );
      unrealBloomPass.threshold = 0;
      unrealBloomPass.strength = 0;
      unrealBloomPass.radius = 0;
      unrealBloomPass.renderToScreen = false;
      // 辉光合成器
      glowComposer = new EffectComposer(renderer);
      glowComposer.renderToScreen = false;
      glowComposer.addPass(new RenderPass(scene, camera));
      glowComposer.addPass(unrealBloomPass);
      // 着色器
      let shaderPass = new ShaderPass(
        new THREE.ShaderMaterial({
          uniforms: {
            baseTexture: { value: null },
            bloomTexture: { value: glowComposer.renderTarget2.texture },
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
      effectComposer.addPass(shaderPass);
    },
  },
};
</script>

<style lang="scss" scoped>
.canvas-container {
  width: 100%;
  height: 100vh;
}
</style>
