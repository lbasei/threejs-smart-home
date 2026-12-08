<template>
    <div class="loading">
        <lottie :options="heartOptions" :height="200" :width="200" />
    </div>
</template>
    
<script>
import lottie from "./lottie.vue";
import heartdata from "./loading.json";
export default {
    name: "lottie-index",
    components: {
        lottie,
    },
    data() {
        return {
            heartOptions: {
                animationData: heartdata,
                loop: true, // 是否循环播放，默认：false
                autoplay: true, // 是否自动播放, 默认true
            },
            heartanim: null,
            Direction: -1,
        };
    },
    mounted() { },
    methods: {
    },
};
</script>
    
<style lang="scss" scoped>
.loading {
    width: 100%;
    height: 100vh;
    background: #2f417c;
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
}
</style>