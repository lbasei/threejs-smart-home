<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-20 15:44:56
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-12-07 10:55:24
-->
<template>
  <div id="app">
    <IndoorSmartHomeView :closable="false" />
  </div>
</template>

<script>
import IndoorSmartHomeView from './components/indoor/IndoorSmartHomeView.vue';

export default {
  name: 'App',
  components: {
    IndoorSmartHomeView,
  },
};
</script>

<style>
#app {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-align: center;
  color: #fff;
}

#mesh-txt {
  position: absolute;
  display: none;
  color: white;
  opacity: 0.8;
  font-size: 14px;
  font-weight: 600;
  pointer-events: none;
  padding: 10px;
  border-radius: 10px;
  cursor: all-scroll;
  -webkit-user-select: none;
  /* Safari 3.1+ */
  -moz-user-select: none;
  /* Firefox 2+ */
  -ms-user-select: none;
  /* IE 10+ */
  user-select: none;
  /* Standard syntax */
  background-image: url("@/assets/3D/hover-bg.png");
  background-size: 100% 100%;
}
</style>
