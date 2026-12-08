<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-16 17:12:24
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-12-07 13:57:46
-->
<template>
    <div class="three-container" :style="viewMode === 'model' ? { backgroundImage: 'url(/city/group/background.jpg)', backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' } : {}">
      <div class="canvas-wrap">
        <div v-show="viewMode === 'huxingtu'" class="image-view">
          <img src="/city/group/huxingtu.png" alt="户型图" />
        </div>
        <div v-show="viewMode === 'model'" class="canvas-inner" ref="canvasWrap">
          <div id="three-container" class="canvas-3d"></div>
          <div v-if="viewMode === 'model' && !modelLoading && !fpMode" class="bar-float-wrap">
            <BarChartPanel :power-data="powerData" @hover-month="onHoverMonth" />
          </div>
          <div v-if="viewMode === 'model' && !modelLoading && !fpMode" class="ring-float-wrap">
            <RingChartPanel :month-data="hoveredMonthData" :month-label="hoveredMonthLabel" />
          </div>
          <div v-if="viewMode === 'model' && !modelLoading && currentModelApi && !fpMode" class="room-light-wrap">
            <RoomLightPanel :modelApi="currentModelApi" />
          </div>
          <!-- 第一人称操作提示 -->
          <div v-if="fpMode" class="fp-hint">
            <span>WASD / 方向键 移动 &nbsp;|&nbsp; 鼠标左键拖拽 转向</span>
          </div>
          <!-- 3D 悬停 tooltip -->
          <div v-if="roomTooltip.visible" class="room-tooltip"
            :style="{ left: roomTooltip.x + 'px', top: roomTooltip.y + 'px' }">
            <div class="tooltip-title">{{ roomTooltip.label }}</div>
            <div class="tooltip-row">
              <span class="tooltip-month">{{ hoveredMonthLabel }}</span>
              <span class="tooltip-val">{{ roomTooltip.kwh }} kWh</span>
            </div>
          </div>
          <div v-show="modelLoading" class="loading-overlay">
            <div class="loading-content">
              <div class="loading-text">{{ modelStage }}</div>
              <div class="loading-sub">{{ modelProgress }}%</div>
              <div class="loading-bar"><div class="loading-fill" :style="{ width: displayProgress + '%' }"></div></div>
            </div>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="mode-toggle-btn" @click="toggleMode">
            {{ viewMode === 'huxingtu' ? '建模' : '户型图' }}
          </button>
          <button v-show="viewMode === 'model' && !fpMode" type="button" class="view-toggle-btn" @click="toggleView">切换视角（俯视 / 正视）</button>
          <button v-show="viewMode === 'model' && !modelLoading && !fpMode" type="button" class="fp-btn" @click="enterFP">看房（第一人称）</button>
          <button v-show="viewMode === 'model' && fpMode" type="button" class="fp-exit-btn" @click="exitFP">退出看房</button>
        </div>
      </div>
    </div>
  </template>
  
  <script>
  import renderModel from "./renderModel2";
  import BarChartPanel from "./chart/BarChartPanel.vue";
  import RingChartPanel from "./chart/RingChartPanel.vue";
  import RoomLightPanel from "./panel/RoomLightPanel.vue";
  let modelApi = null;
  export default {
    name: "practice-model",
    components: { BarChartPanel, RingChartPanel, RoomLightPanel },
    data() {
      const rooms = [
        { key: 'master',  label: '主卧' },
        { key: 'second',  label: '次卧' },
        { key: 'guest',   label: '客卧' },
        { key: 'living',  label: '客餐厅' },
        { key: 'toilet1', label: '卫生间1' },
        { key: 'toilet2', label: '卫生间2' },
        { key: 'kitchen', label: '厨房' },
      ];
      const months = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
      // 按房间特点随机生成全年月度用电量（kWh）
      const powerData = rooms.map((r) => ({
        ...r,
        monthly: months.map((_, mi) => {
          const base = r.key === 'living' ? 80 : r.key === 'master' ? 45 : r.key === 'kitchen' ? 55 : r.key === 'guest' ? 38 : r.key === 'second' ? 32 : 18;
          const season = [1,2,11,12].includes(mi + 1) ? 1.3 : [6,7,8].includes(mi + 1) ? 1.4 : 1;
          return Math.round(base * season * (0.85 + Math.random() * 0.3));
        }),
      }));
      const hoveredMonthIdx = new Date().getMonth();
      return {
        timer: null,
        viewMode: 'huxingtu',
        modelLoading: false,
        modelProgress: 0,
        modelStage: '准备加载',
        displayProgress: 0,
        progressTicker: null,
        currentModelApi: null,
        rooms,
        months,
        powerData,
        hoveredMonthIdx,
        roomTooltip: { visible: false, x: 0, y: 0, label: '', kwh: 0 },
        fpMode: false,
      };
    },
    computed: {
      hoveredMonthLabel() {
        return this.months[this.hoveredMonthIdx];
      },
      hoveredMonthData() {
        return this.powerData.map((r) => ({
          label: r.label,
          value: r.monthly[this.hoveredMonthIdx],
        }));
      },
    },
    mounted() {},
    beforeDestroy() {
      this.stopProgressTicker();
      if (modelApi && modelApi.onClearModelData) modelApi.onClearModelData();
      modelApi = null;
    },
    methods: {
      async toggleMode() {
        if (this.viewMode === 'huxingtu') {
          this.viewMode = 'model';
          await this.$nextTick();
          if (!modelApi) {
            this.modelLoading = true;
            this.modelProgress = 0;
            this.displayProgress = 0;
            this.modelStage = '准备加载';
            this.stopProgressTicker();
            modelApi = new renderModel("#three-container");
            modelApi.modelProgressCallback = (e) => {
              const p = e.progress != null ? e.progress : (e.total > 0 ? Math.round((e.loaded / e.total) * 100) : 0);
              this.modelProgress = Math.min(p, 100);
              if (e.stage) this.modelStage = e.stage;
              this.animateProgressTo(p);
            };
            try {
              await modelApi.init();
            } finally {
              this.modelProgress = 100;
              this.displayProgress = 100;
              this.stopProgressTicker();
              setTimeout(() => {
                this.modelLoading = false;
                this.currentModelApi = modelApi;
                if (modelApi.setupRoomHover) {
                  modelApi.setupRoomHover(
                    (info) => this.onRoomHover(info),
                    () => this.onRoomLeave()
                  );
                }
              }, 300);
            }
            this.ensureSizeAfterLayout();
          } else {
            this.ensureSizeAfterLayout();
          }
        } else {
          this.viewMode = 'huxingtu';
        }
      },
      animateProgressTo(target) {
        this.stopProgressTicker();
        const step = () => {
          const diff = target - this.displayProgress;
          if (Math.abs(diff) < 1) {
            this.displayProgress = target;
          } else {
            this.displayProgress += diff * 0.15;
            this.progressTicker = requestAnimationFrame(step);
          }
        };
        this.progressTicker = requestAnimationFrame(step);
      },
      stopProgressTicker() {
        if (this.progressTicker) {
          cancelAnimationFrame(this.progressTicker);
          this.progressTicker = null;
        }
      },
      ensureSizeAfterLayout() {
        this.stopProgressTicker();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (modelApi && modelApi.syncSize) modelApi.syncSize();
          });
        });
      },
      onHoverMonth(idx) {
        this.hoveredMonthIdx = idx;
      },
      onRoomHover({ key, label, x, y }) {
        const roomData = this.powerData.find((r) => r.key === key);
        const kwh = roomData ? roomData.monthly[this.hoveredMonthIdx] : 0;
        this.roomTooltip = { visible: true, x, y, label, kwh };
      },
      onRoomLeave() {
        this.roomTooltip = { ...this.roomTooltip, visible: false };
      },
      toggleView() {
        if (modelApi && modelApi.switchCameraView) modelApi.switchCameraView();
      },
      enterFP() {
        if (modelApi && modelApi.enterFirstPerson) {
          modelApi.enterFirstPerson();
          this.fpMode = true;
        }
      },
      exitFP() {
        if (modelApi && modelApi.exitFirstPerson) {
          modelApi.exitFirstPerson();
          this.fpMode = false;
        }
      },
    },
  };
  </script>
  
  <style lang="scss" scoped>
  .three-container {
    width: 100%;
    height: 100vh;
    position: relative;
    .canvas-wrap {
      width: 100%;
      height: 100%;
      position: relative;
      display: flex;
      flex-direction: column;
      .image-view {
        flex: 1;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(20, 40, 70, 0.6);
        img {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
        }
      }
      .canvas-inner {
        flex: 1;
        min-height: 0;
        position: relative;
        .canvas-3d {
          width: 100%;
          height: 100%;
        }
        .bar-float-wrap {
          position: absolute;
          top: 12px;
          left: 12px;
          width: 260px;
          height: 220px;
          z-index: 10;
          pointer-events: auto;
          background: rgba(12, 28, 52, 0.88);
          border: 1px solid rgba(47, 147, 255, 0.35);
          border-radius: 8px;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4);
          overflow: hidden;
        }
        .ring-float-wrap {
          position: absolute;
          top: 12px;
          right: 12px;
          width: 260px;
          height: 220px;
          z-index: 10;
          pointer-events: auto;
          background: rgba(12, 28, 52, 0.88);
          border: 1px solid rgba(47, 147, 255, 0.35);
          border-radius: 8px;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4);
          overflow: hidden;
        }
        .room-light-wrap {
          position: absolute;
          bottom: 16px;
          left: 16px;
          z-index: 10;
          pointer-events: auto;
        }
        .room-tooltip {
          position: absolute;
          z-index: 20;
          pointer-events: none;
          transform: translateX(-50%);
          background: rgba(12, 28, 52, 0.95);
          border: 1px solid rgba(47, 147, 255, 0.5);
          border-radius: 6px;
          padding: 7px 12px;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
          white-space: nowrap;
          .tooltip-title {
            font-size: 12px;
            font-weight: 600;
            color: rgba(255, 255, 255, 0.95);
            margin-bottom: 4px;
          }
          .tooltip-row {
            display: flex;
            align-items: center;
            gap: 8px;
            .tooltip-month {
              font-size: 11px;
              color: rgba(47, 147, 255, 0.9);
            }
            .tooltip-val {
              font-size: 13px;
              font-weight: 700;
              color: rgba(255, 220, 80, 1);
            }
          }
        }
        .fp-hint {
          position: absolute;
          bottom: 12px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 20;
          background: rgba(0, 0, 0, 0.55);
          border: 1px solid rgba(255, 255, 255, 0.18);
          border-radius: 20px;
          padding: 5px 18px;
          pointer-events: none;
          span {
            font-size: 12px;
            color: rgba(255, 255, 255, 0.8);
            white-space: nowrap;
          }
        }
        .loading-overlay {
          position: absolute;
          left: 0;
          top: 0;
          right: 0;
          bottom: 0;
          background: rgba(12, 28, 52, 0.85);
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .loading-content {
          width: 280px;
          .loading-text {
            color: rgba(255, 255, 255, 0.95);
            font-size: 15px;
            font-weight: 500;
            margin-bottom: 4px;
            text-align: center;
          }
          .loading-sub {
            color: rgba(255, 255, 255, 0.7);
            font-size: 12px;
            margin-bottom: 12px;
            text-align: center;
          }
          .loading-bar {
            height: 6px;
            background: rgba(47, 147, 255, 0.2);
            border-radius: 3px;
            overflow: hidden;
          }
          .loading-fill {
            height: 100%;
            background: linear-gradient(90deg, #2f93ff, #5babff);
            border-radius: 3px;
            transition: width 0.2s ease;
          }
        }
      }
      .btn-row {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 12px 0 16px;
      }
      .mode-toggle-btn,
      .view-toggle-btn,
      .fp-btn,
      .fp-exit-btn {
        padding: 8px 20px;
        font-size: 13px;
        color: rgba(255, 255, 255, 0.95);
        background: rgba(47, 147, 255, 0.35);
        border: 1px solid rgba(47, 147, 255, 0.7);
        border-radius: 6px;
        cursor: pointer;
        transition: background 0.2s;
      }
      .mode-toggle-btn:hover,
      .view-toggle-btn:hover,
      .fp-btn:hover {
        background: rgba(47, 147, 255, 0.5);
      }
      .fp-btn {
        background: rgba(80, 200, 140, 0.35);
        border-color: rgba(80, 200, 140, 0.7);
      }
      .fp-btn:hover {
        background: rgba(80, 200, 140, 0.5);
      }
      .fp-exit-btn {
        background: rgba(220, 80, 80, 0.4);
        border-color: rgba(220, 80, 80, 0.75);
      }
      .fp-exit-btn:hover {
        background: rgba(220, 80, 80, 0.6);
      }
    }
  }
  </style>
  