<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-16 17:12:24
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-11-21 15:03:39
-->
<template>
    <div class="three-container room-scene-root">
      <div ref="screenDom" id="three-container" class="canvas-container"></div>
      <div id="mesh-txt" class="mesh-txt"></div>
    </div>
  </template>
  
  <script>
  import renderModel from "./renderModel";
  var modelApi = null;
  export default {
    name: "single-model",
    data() {
      return {
        timer:null
      };
    },
    // 页面渲染完毕之后，启用方法
    mounted() {
      modelApi = new renderModel("#three-container");
      const load = modelApi.init();
      if(load) {
        this.$emit("handleLoadMask", load);
      }
    },
    beforeDestroy() {
      modelApi.onClearModelData();
      modelApi = null;
      clearInterval(this.timer);
    },
    methods: {},
  };
  </script>
  
  <style lang="scss" scoped>
  .room-scene-root {
    background: radial-gradient(
      ellipse 120% 100% at 50% 32%,
      #040d1a 0%,
      #02060c 48%,
      #000000 100%
    );
    /* 与三维径向底呼应，略加暗角让视线集中在模型 */
    box-shadow: inset 0 0 120px rgba(0, 0, 0, 0.35);
  }
  .three-container {
    width: 100%;
    height: 100vh;
    position: relative;
    overflow: hidden;
    .canvas-container {
      position: absolute;
      width: 100%;
      height: 100%;
    }
  }
  .mesh-txt {
    position: absolute;
    display: none;
    z-index: 20;
    max-width: 240px;
    padding: 8px 12px;
    font-size: 12px;
    line-height: 1.4;
    letter-spacing: 0.02em;
    color: rgba(232, 240, 255, 0.95);
    pointer-events: none;
    background: rgba(4, 12, 22, 0.55);
    border: 1px solid rgba(255, 170, 68, 0.28);
    border-radius: 6px;
    box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    text-shadow: 0 0 20px rgba(255, 170, 68, 0.15);
  }
  </style>
  