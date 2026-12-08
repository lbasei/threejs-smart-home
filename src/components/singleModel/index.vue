<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-16 17:12:24
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-11-21 15:04:54
-->
<template>
  <div class="three-container">
    <div ref="screenDom" id="three-container" class="canvas-container"></div>
    <div id="mesh-txt"></div>
  </div>
</template>

<script>
import renderModel from "./renderModel";
import {mockWarnData} from "./mockWarn.js";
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
    let mockIndex = 0;
    this.timer = setInterval(()=>{
      console.log(mockIndex)
      if(mockIndex > mockWarnData.length - 1){
        mockIndex = 0;
      }
      modelApi.findAndMoveMaterialPosition(mockWarnData[mockIndex].id);
      mockIndex = mockIndex + 1;
    },4000)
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
.three-container {
  width: 100%;
  height: 100%;
  position: relative;
  .canvas-container {
    position:absolute;
    width: 100%;
    height: 100%;
  }
}
</style>
