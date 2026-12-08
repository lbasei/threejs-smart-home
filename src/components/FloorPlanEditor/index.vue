<template>
  <div class="floor-plan-editor">
    <TopBar :time="hudTime" @settings="onSettings" />

    <div class="editor-body">
      <!-- 左侧设备/家具面板 -->
      <DevicePanel
        :visible="currentStepKey === 'furniture' || currentStepKey === 'devices'"
        :title="currentStepKey === 'furniture' ? '家具' : '设备'"
        :items="currentStepKey === 'furniture' ? furnitureCatalog : deviceCatalog"
        :selectedId="currentPlacementModelId"
        @select="onDeviceSelect"
      />

      <!-- 中央画布区 -->
      <div class="main-canvas-area">
        <!-- 上传引导 -->
        <div v-if="currentStepKey === 'start' && !floorPlan" class="upload-zone" @click="triggerUpload" @dragover.prevent @drop.prevent="onDrop">
          <input
            ref="fileInput"
            type="file"
            accept=".dxf,.dwg,.jpg,.jpeg,.png,.bmp,.webp"
            style="display:none"
            @change="onFileChange"
          />
          <div class="upload-zone__content">
            <svg class="upload-zone__icon" viewBox="0 0 64 64" width="64" height="64">
              <rect x="8" y="8" width="48" height="48" rx="6" fill="none" stroke="currentColor" stroke-width="2" opacity="0.3" />
              <path d="M32 20v24M20 32h24" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
            </svg>
            <p class="upload-zone__title">上传户型图</p>
            <p class="upload-zone__hint">支持 DXF / DWG / JPG / PNG 格式<br />点击或拖拽文件到此区域</p>
          </div>
        </div>

        <!-- 加载中覆盖层 -->
        <div v-if="isLoading" class="loading-overlay">
          <div class="loading-content">
            <div class="loading-spinner" />
            <div class="loading-stage">{{ loadingStage }}</div>
            <div class="loading-bar">
              <div class="loading-fill" :style="{ width: loadingProgress + '%' }" />
            </div>
            <div class="loading-pct">{{ loadingProgress }}%</div>
          </div>
        </div>

        <!-- 2D 画布 -->
        <div v-show="viewMode === '2d' && floorPlan" class="canvas-2d-wrap">
          <canvas
            ref="canvas2d"
            class="canvas-2d"
            @mousedown="onCanvasMouseDown"
            @mousemove="onCanvasMouseMove"
            @mouseup="onCanvasMouseUp"
            @mouseleave="onCanvasMouseUp"
            @dblclick="onCanvasDoubleClick"
            @wheel.prevent="onCanvasWheel"
          />
        </div>

        <!-- 户型分析结果面板 -->
        <div
          v-if="floorPlan && currentStep >= 1 && analysisStats"
          class="analysis-panel"
        >
          <div class="analysis-panel__title">
            <svg viewBox="0 0 20 20" width="14" height="14">
              <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/>
              <path d="M10 6v5M10 13v1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            </svg>
            户型分析结果
          </div>
          <div class="analysis-panel__grid">
            <div class="analysis-stat">
              <span class="analysis-stat__val">{{ analysisStats.wallCount }}</span>
              <span class="analysis-stat__label">墙体</span>
            </div>
            <div class="analysis-stat">
              <span class="analysis-stat__val">{{ analysisStats.roomCount }}</span>
              <span class="analysis-stat__label">房间</span>
            </div>
            <div class="analysis-stat">
              <span class="analysis-stat__val">{{ analysisStats.doorCount }}</span>
              <span class="analysis-stat__label">门</span>
            </div>
            <div class="analysis-stat">
              <span class="analysis-stat__val">{{ analysisStats.windowCount }}</span>
              <span class="analysis-stat__label">窗户</span>
            </div>
          </div>
          <div v-if="floorPlan.sourceType === 'image'" class="analysis-panel__meta">
            图片尺寸 {{ floorPlan.imageWidth }} × {{ floorPlan.imageHeight }}
          </div>
          <div v-if="analysisStats.wallCount === 0" class="analysis-panel__warn">
            未检测到墙体，请检查图片是否为清晰的户型图
          </div>
        </div>

        <!-- 步骤工具栏 -->
        <div v-if="floorPlan && viewMode === '2d'" class="step-toolbar">
          <template v-if="currentStepKey === 'walls'">
            <span class="step-toolbar__hint">黄色线条为检测到的墙体轮廓，可拖拽画布平移/滚轮缩放</span>
          </template>
          <template v-if="currentStepKey === 'doors'">
            <span class="step-toolbar__hint">绿色标记为门，蓝色标记为窗</span>
            <button class="step-toolbar__btn" @click="addDoorAtCenter">+ 添加门</button>
            <button class="step-toolbar__btn" @click="addWindowAtCenter">+ 添加窗</button>
          </template>
          <template v-if="currentStepKey === 'furniture' || currentStepKey === 'devices'">
            <span class="step-toolbar__hint">从左侧面板选择后，点击画布放置</span>
            <button
              v-if="placementMode"
              class="step-toolbar__btn step-toolbar__btn--warn"
              @click="exitPlacementMode"
            >退出放置</button>
            <button
              v-if="furniturePlacements.length"
              class="step-toolbar__btn step-toolbar__btn--danger"
              @click="clearPlacements"
            >清空全部</button>
          </template>
        </div>

        <!-- 3D 容器 -->
        <div
          v-show="viewMode === '3d'"
          ref="canvas3d"
          class="canvas-3d"
        />

        <!-- 3D 模式切换栏 -->
        <div v-if="viewMode === '3d'" class="view-3d-toolbar">
          <button
            class="view-3d-btn"
            :class="{ 'view-3d-btn--active': is3dPreview }"
            @click="switch3dMode(true)"
          >预览</button>
          <button
            class="view-3d-btn"
            :class="{ 'view-3d-btn--active': !is3dPreview }"
            @click="switch3dMode(false)"
          >高级</button>
          <button class="view-3d-btn" @click="backTo2D">返回编辑</button>
        </div>
      </div>

      <!-- 右侧步骤面板 -->
      <StepSidebar
        :steps="steps"
        :currentStep="currentStep"
        :canNext="canGoNext"
        @next="goNextStep"
        @goto="goToStep"
      />
    </div>
  </div>
</template>

<script>
import { parseCadFile } from '@/utils/cadParser';
import { isWindowWall, extractDwgWindowPlacements } from '@/utils/floorPlanUtils';
import { buildFloorPlan3D, setupLighting, createBackgroundTexture } from '@/utils/floorPlanBuilder';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import TopBar from './TopBar.vue';
import StepSidebar from './StepSidebar.vue';
import DevicePanel from './DevicePanel.vue';

export default {
  name: 'FloorPlanEditor',
  components: { TopBar, StepSidebar, DevicePanel },
  data() {
    return {
      currentStep: 0,
      steps: [
        { key: 'start', label: '开始', status: 'active' },
        { key: 'walls', label: '分析墙体', status: 'pending' },
        { key: 'doors', label: '分析门窗', status: 'pending' },
        { key: 'furniture', label: '家具设置', status: 'pending' },
        { key: 'devices', label: '设备设置', status: 'pending' },
        { key: '3d', label: '3D', status: 'pending' }
      ],

      floorPlan: null,
      viewMode: '2d',
      hudTime: '19:20',

      // 2D canvas
      canvas2d: null,
      ctx: null,
      canvasScale: 1,
      offsetX: 0,
      offsetY: 0,
      dragStart: null,
      selectedVertex: null,

      // 加载状态
      isLoading: false,
      loadingStage: '',
      loadingProgress: 0,
      loadingTimer: null,
      loadingFinishTimer: null,

      // 墙体分析
      wallsAnalyzed: false,
      doorsAnalyzed: false,

      // 门窗数据
      detectedDoors: [],
      detectedWindows: [],

      // 家具/设备
      furniturePlacements: [],
      currentPlacementModelId: '',
      placementMode: false,

      furnitureCatalog: [
        { id: 'sofa', name: '沙发', icon: '🛋', path: '/room/guizi.glb' },
        { id: 'bed', name: '床', icon: '🛏', path: '/room/yigui.glb' },
        { id: 'table', name: '餐桌', icon: '🪑', path: '/room/guizi.glb' },
        { id: 'chair', name: '椅子', icon: '💺', path: '/room/guizi.glb' },
        { id: 'cabinet', name: '柜子', icon: '🗄', path: '/room/guizi.glb' },
        { id: 'wardrobe', name: '衣柜', icon: '👔', path: '/room/yigui.glb' }
      ],
      deviceCatalog: [
        { id: 'toilet', name: '马桶', icon: '🚽' },
        { id: 'light', name: '灯', icon: '💡' },
        { id: 'washer', name: '洗衣机', icon: '🫧' },
        { id: 'ac', name: '空调', icon: '❄' },
        { id: 'curtain', name: '窗帘', icon: '🪟' },
        { id: 'fridge', name: '冰箱', icon: '🧊' },
        { id: 'heater', name: '热水器', icon: '🔥' },
        { id: 'range_hood', name: '油烟机', icon: '🌬' }
      ],

      // 窗户目录
      windowCatalog: [
        { id: 'window_1', name: '窗户', path: '/room/chuanghu.glb' }
      ],

      // 3D
      three: null,
      is3dPreview: true,

      // 2D 流动相位
      flowPhase2d: 0,
      flowAnimHandle: null,

      // 源图片（图片上传时保留用于 2D 底图）
      sourceImageEl: null
    };
  },
  computed: {
    currentStepKey() {
      return this.steps[this.currentStep]?.key || 'start';
    },
    canGoNext() {
      const key = this.currentStepKey;
      if (key === 'start') return !!this.floorPlan;
      if (key === 'walls') return this.wallsAnalyzed;
      if (key === 'doors') return this.doorsAnalyzed;
      if (key === 'furniture') return true;
      if (key === 'devices') return true;
      if (key === '3d') return false;
      return false;
    },
    analysisStats() {
      if (!this.floorPlan) return null;
      return {
        wallCount: (this.floorPlan.walls || []).length,
        roomCount: (this.floorPlan.rooms || []).length,
        doorCount: (this.detectedDoors || []).length,
        windowCount: (this.detectedWindows || []).length
      };
    }
  },
  mounted() {
    this.initCanvas2D();
    this.refreshHudClock();
    this._clockTimer = setInterval(() => this.refreshHudClock(), 60000);
    window.addEventListener('resize', this.onResize);
    this._resizeObs = new ResizeObserver(() => this.onResize());
    this.$nextTick(() => {
      const wrap = this.$refs.canvas2d?.parentElement;
      if (wrap) this._resizeObs.observe(wrap);
    });
  },
  beforeDestroy() {
    this._resizeObs?.disconnect();
    if (this._clockTimer) clearInterval(this._clockTimer);
    window.removeEventListener('resize', this.onResize);
    this.stopFlowAnimation();
    this.stopLoading();
    this.destroyThree();
  },
  watch: {
    currentStep() {
      this.syncFlowAnimation();
      if (this.currentStepKey === '3d' && this.floorPlan) {
        this.viewMode = '3d';
        this.$nextTick(() => {
          requestAnimationFrame(() => this.initThree());
        });
      } else {
        if (this.viewMode === '3d') {
          this.destroyThree();
        }
        this.viewMode = '2d';
      }
    },
    floorPlan() {
      this.syncFlowAnimation();
      if (this.floorPlan) {
        this.$nextTick(() => this.scheduleFitViewAndRender());
      }
    }
  },
  methods: {
    // ==================== 步骤管理 ====================
    goNextStep() {
      if (!this.canGoNext) return;

      this.steps[this.currentStep].status = 'completed';
      if (this.currentStep < this.steps.length - 1) {
        this.currentStep++;
        this.steps[this.currentStep].status = 'active';
      }

      const key = this.currentStepKey;
      if (key === 'walls' && !this.wallsAnalyzed) {
        this.runWallAnalysis();
      }
      if (key === 'doors' && !this.doorsAnalyzed) {
        this.runDoorAnalysis();
      }
      if (key === '3d') {
        this.enter3D();
      }
      this.exitPlacementMode();
    },
    goToStep(idx) {
      if (idx > this.currentStep) return;
      for (let i = idx; i < this.steps.length; i++) {
        this.steps[i].status = i === idx ? 'active' : 'pending';
      }
      for (let i = 0; i < idx; i++) {
        this.steps[i].status = 'completed';
      }
      this.currentStep = idx;
    },

    // ==================== 文件上传 ====================
    triggerUpload() {
      this.$refs.fileInput?.click();
    },
    onDrop(e) {
      const file = e.dataTransfer?.files?.[0];
      if (file) this.processFile(file);
    },
    onFileChange(e) {
      const file = e.target?.files?.[0];
      if (file) this.processFile(file);
      if (e.target) e.target.value = '';
    },
    async processFile(file) {
      this.startLoading('读取文件中');
      try {
        this.floorPlan = await parseCadFile(file, {
          onProgress: (stage, pct) => {
            this.loadingStage = stage;
            this.loadingProgress = pct;
          }
        });

        console.log('[FloorPlanEditor] 解析完成:', {
          sourceType: this.floorPlan.sourceType,
          wallCount: this.floorPlan.walls?.length,
          bounds: this.floorPlan.bounds
        });

        if (this.floorPlan.sourceType === 'image' && this.floorPlan.sourceImage) {
          const img = new Image();
          img.src = this.floorPlan.sourceImage;
          await new Promise(r => { img.onload = r; });
          this.sourceImageEl = img;
        } else {
          this.sourceImageEl = null;
        }

        if (this.floorPlan.sourceType === 'cad') {
          try {
            const b = this.floorPlan.bounds || {};
            const boundsMaxDim = Math.max(b.width || 10, b.height || 10);
            const isMmPlan = boundsMaxDim > 100;
            this.furniturePlacements = extractDwgWindowPlacements(this.floorPlan, {
              windowModelId: this.windowCatalog[0]?.id || 'window_1',
              windowHeight: isMmPlan ? 2800 : 2.8
            });
          } catch (e) {
            console.warn('窗户提取失败:', e);
            this.furniturePlacements = [];
          }
        } else {
          this.furniturePlacements = [];
        }

        this.wallsAnalyzed = false;
        this.doorsAnalyzed = false;
        this.detectedDoors = this.floorPlan.doors || [];
        this.detectedWindows = this.floorPlan.windows || [];
        this._needsFitView = true;

        this.stopLoading(true);

        this.$nextTick(() => {
          this.goNextStep();
          this.$nextTick(() => {
            this.scheduleFitViewAndRender();
            console.log('[FloorPlanEditor] 渲染触发完成, currentStep:', this.currentStep,
              'viewMode:', this.viewMode,
              'canvasWrap尺寸:', this.canvas2d?.parentElement?.clientWidth, '×', this.canvas2d?.parentElement?.clientHeight);
          });
        });
      } catch (err) {
        console.error('解析失败:', err);
        alert('解析失败: ' + (err.message || '未知错误'));
        this.stopLoading();
      }
    },

    // ==================== 分析步骤 ====================
    runWallAnalysis() {
      this.startLoading('分析墙体中');
      let progress = 10;
      const timer = setInterval(() => {
        progress = Math.min(90, progress + Math.floor(Math.random() * 15) + 5);
        this.loadingProgress = progress;
      }, 200);

      setTimeout(() => {
        clearInterval(timer);
        this.wallsAnalyzed = true;
        this.stopLoading(true);
        this.$nextTick(() => {
          this.onResize();
          this.fitView();
          this.render2D();
        });
      }, 1200);
    },
    runDoorAnalysis() {
      this.startLoading('分析门窗中');
      let progress = 10;
      const timer = setInterval(() => {
        progress = Math.min(90, progress + Math.floor(Math.random() * 15) + 5);
        this.loadingProgress = progress;
      }, 200);

      setTimeout(() => {
        clearInterval(timer);
        this.doorsAnalyzed = true;
        this.stopLoading(true);
        this.$nextTick(() => this.scheduleFitViewAndRender());
      }, 1000);
    },

    // ==================== 加载状态 ====================
    startLoading(stage) {
      this.stopLoading();
      this.isLoading = true;
      this.loadingStage = stage;
      this.loadingProgress = 5;
    },
    stopLoading(finish) {
      if (this.loadingTimer) {
        clearInterval(this.loadingTimer);
        this.loadingTimer = null;
      }
      if (this._stopLoadingTimeout) {
        clearTimeout(this._stopLoadingTimeout);
        this._stopLoadingTimeout = null;
      }
      if (finish) {
        this.loadingStage = '完成';
        this.loadingProgress = 100;
        this._stopLoadingTimeout = setTimeout(() => {
          this._stopLoadingTimeout = null;
          this.isLoading = false;
          this.loadingProgress = 0;
        }, 300);
      } else {
        this.isLoading = false;
        this.loadingProgress = 0;
      }
    },

    // ==================== 2D 画布 ====================
    initCanvas2D() {
      this.$nextTick(() => {
        const el = this.$refs.canvas2d;
        if (!el) return;
        this.canvas2d = el;
        this.ctx = el.getContext('2d');
        this.onResize();
      });
    },
    onResize(retryCount = 0) {
      if (!this.canvas2d) return;
      const wrap = this.canvas2d.parentElement;
      if (!wrap) return;
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w <= 0 || h <= 0) {
        if (retryCount < 10) {
          requestAnimationFrame(() => this.onResize(retryCount + 1));
        }
        return;
      }
      this.canvas2d.width = w * dpr;
      this.canvas2d.height = h * dpr;
      this.canvas2d.style.width = w + 'px';
      this.canvas2d.style.height = h + 'px';
      if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render2D();
    },
    scheduleFitViewAndRender(retries = 30) {
      const attempt = () => {
        if (!this.canvas2d) {
          const el = this.$refs.canvas2d;
          if (el) {
            this.canvas2d = el;
            this.ctx = el.getContext('2d');
          }
        }
        const wrap = this.canvas2d?.parentElement;
        let w = wrap ? wrap.clientWidth : 0;
        let h = wrap ? wrap.clientHeight : 0;
        if (w <= 0 || h <= 0) {
          const mainArea = this.$el?.querySelector('.main-canvas-area');
          if (mainArea) {
            w = mainArea.clientWidth;
            h = mainArea.clientHeight;
          }
        }
        if (w > 0 && h > 0) {
          this.onResize();
          this._needsFitView = true;
          this.render2D();
          console.log('[scheduleFitViewAndRender] 渲染成功, 尺寸:', w, '×', h);
          return;
        }
        if (retries > 0) {
          retries--;
          setTimeout(() => requestAnimationFrame(attempt), 80);
        } else {
          console.warn('[scheduleFitViewAndRender] 所有重试用完, wrap尺寸仍为0');
        }
      };
      this.$nextTick(() => requestAnimationFrame(attempt));
    },
    fitView() {
      if (!this.floorPlan?.walls?.length) return;
      const { bounds } = this.floorPlan;
      const wrap = this.canvas2d?.parentElement;
      if (!wrap) return;
      const w = wrap.clientWidth || 800;
      const h = wrap.clientHeight || 600;
      const pad = 60;
      const s = Math.min(
        (w - pad * 2) / (bounds.width || 1),
        (h - pad * 2) / (bounds.height || 1)
      );
      this.canvasScale = Math.max(s, 0.01);
      this.offsetX = (w - bounds.width * this.canvasScale) / 2 - bounds.minX * this.canvasScale;
      this.offsetY = (h - bounds.height * this.canvasScale) / 2 - bounds.minY * this.canvasScale;
    },
    toScreen(x, y) {
      const wrap = this.canvas2d?.parentElement;
      const h = wrap ? wrap.clientHeight : 600;
      return {
        x: x * this.canvasScale + this.offsetX,
        y: h - (y * this.canvasScale + this.offsetY)
      };
    },
    toWorld(sx, sy) {
      const wrap = this.canvas2d?.parentElement;
      const h = wrap ? wrap.clientHeight : 600;
      return {
        x: (sx - this.offsetX) / this.canvasScale,
        y: (h - sy - this.offsetY) / this.canvasScale
      };
    },

    // ==================== 2D 渲染 ====================
    render2D() {
      if (!this.canvas2d) {
        const el = this.$refs.canvas2d;
        if (!el) {
          if (!this._render2dWarnOnce) {
            console.warn('[render2D] canvas ref 未找到');
            this._render2dWarnOnce = true;
          }
          return;
        }
        this.canvas2d = el;
        this.ctx = el.getContext('2d');
      }
      if (!this.ctx) return;
      const wrap = this.canvas2d.parentElement;
      if (!wrap) return;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w <= 0 || h <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const cw = this.canvas2d.width;
      if (cw === 0 || Math.abs(cw / dpr - w) > 2) {
        this.canvas2d.width = w * dpr;
        this.canvas2d.height = h * dpr;
        this.canvas2d.style.width = w + 'px';
        this.canvas2d.style.height = h + 'px';
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const ctx = this.ctx;
      this.drawBackground(ctx, w, h);
      if (!this.floorPlan?.walls?.length) return;

      if (this._needsFitView && this.floorPlan.bounds) {
        this.fitView();
        this._needsFitView = false;
        console.log('[render2D] fitView 完成:', {
          canvasScale: this.canvasScale,
          offsetX: this.offsetX,
          offsetY: this.offsetY,
          bounds: this.floorPlan.bounds,
          canvasSize: w + '×' + h
        });
      }

      if (this.sourceImageEl) {
        this.drawSourceImage(ctx, w, h);
      }

      if (this.floorPlan.rooms?.length) {
        this.drawRooms(ctx);
      }

      this.drawWalls(ctx);

      if (this.currentStep >= 2) {
        this.drawDoorsAndWindows(ctx);
      }

      if (this.currentStep >= 3) {
        this.drawPlacements(ctx);
      }
    },
    drawBackground(ctx, w, h) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#1a1c23');
      g.addColorStop(1, '#0d0e12');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    drawSourceImage(ctx) {
      if (!this.sourceImageEl || !this.floorPlan) return;
      const b = this.floorPlan.bounds;
      // 图片左下角 (minX, minY) 和右上角 (maxX, maxY)，坐标已 Y-up
      const topLeft = this.toScreen(b.minX, b.maxY);
      const botRight = this.toScreen(b.maxX, b.minY);
      const dw = botRight.x - topLeft.x;
      const dh = botRight.y - topLeft.y;
      ctx.save();
      ctx.globalAlpha = 0.45;
      // 图片原始坐标是 Y-down，需要翻转绘制
      ctx.translate(topLeft.x, topLeft.y);
      ctx.scale(1, 1);
      ctx.drawImage(this.sourceImageEl, 0, 0, dw, dh);
      ctx.restore();
    },
    drawRooms(ctx) {
      const rooms = this.floorPlan.rooms || [];
      rooms.forEach(room => {
        const pts = room.polygon || room.points || [];
        if (pts.length < 3) return;
        const screenPts = pts.map(p => this.toScreen(p.x, p.y));

        ctx.save();
        ctx.beginPath();
        screenPts.forEach((sp, i) => {
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(58, 123, 213, 0.06)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(58, 123, 213, 0.3)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();

        if (room.center) {
          const cp = this.toScreen(room.center.x, room.center.y);
          this.drawLabel(ctx, room.name || room.id || '房间', cp.x, cp.y);
        }
      });
    },
    drawWalls(ctx) {
      let drawn = 0;
      this.floorPlan.walls.forEach(wall => {
        if (wall.sourceBlock === 'GAP_WINDOW') return;
        const verts = wall.vertices || [];
        if (verts.length < 2) return;
        const isWin = isWindowWall(wall);
        const n = verts.length;
        const segCount = wall.closed ? n : n - 1;
        for (let i = 0; i < segCount; i++) {
          const a = verts[i];
          const b = wall.closed ? verts[(i + 1) % n] : verts[i + 1];
          const p0 = this.toScreen(a.x, a.y);
          const p1 = this.toScreen(b.x, b.y);
          this.drawWallSegment(ctx, p0, p1, isWin);
          drawn++;
        }
      });
      if (!this._wallsDrawnOnce && drawn > 0) {
        console.log('[drawWalls] 绘制了', drawn, '条线段, 首个点:', this.toScreen(
          this.floorPlan.walls[0].vertices[0].x,
          this.floorPlan.walls[0].vertices[0].y
        ));
        this._wallsDrawnOnce = true;
      }
    },
    drawWallSegment(ctx, p0, p1, isWindow) {
      const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      if (len < 0.5) return;

      // 单条中心线
      ctx.save();
      ctx.strokeStyle = isWindow ? 'rgba(240, 192, 64, 0.5)' : 'rgba(240, 192, 64, 0.9)';
      ctx.lineWidth = isWindow ? 1.5 : 2.5;
      ctx.shadowColor = 'rgba(240, 192, 64, 0.45)';
      ctx.shadowBlur = isWindow ? 4 : 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.restore();

      // 端点圆点（帮助可视化连接）
      ctx.fillStyle = 'rgba(240, 192, 64, 0.6)';
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 2.5, 0, Math.PI * 2);
      ctx.arc(p1.x, p1.y, 2.5, 0, Math.PI * 2);
      ctx.fill();

      if (!isWindow && len > 40) {
        ctx.save();
        ctx.strokeStyle = 'rgba(240, 192, 64, 0.2)';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 12]);
        ctx.lineDashOffset = -(this.flowPhase2d % 5000) * 1.5;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    },
    drawDoorsAndWindows(ctx) {
      const doors = this.detectedDoors || [];
      const windows = this.detectedWindows || [];

      doors.forEach(d => {
        const c = this.toScreen(d.center.x, d.center.y);
        const hw = d.width * this.canvasScale * 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(64, 240, 160, 0.8)';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = 'rgba(64, 240, 160, 0.4)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(c.x, c.y, Math.max(hw, 6), 0, Math.PI, true);
        ctx.stroke();
        ctx.restore();
        this.drawLabel(ctx, '门', c.x, c.y - 12, 'rgba(64, 240, 160, 0.9)');
      });

      windows.forEach(w => {
        const c = this.toScreen(w.center.x, w.center.y);
        const hw = w.width * this.canvasScale * 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 180, 255, 0.8)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(c.x - hw, c.y);
        ctx.lineTo(c.x + hw, c.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        this.drawLabel(ctx, '窗', c.x, c.y - 12, 'rgba(100, 180, 255, 0.9)');
      });
    },
    drawPlacements(ctx) {
      const allCatalog = [...this.furnitureCatalog, ...this.deviceCatalog, ...this.windowCatalog];
      this.furniturePlacements.forEach((p, idx) => {
        const sp = this.toScreen(p.x, p.y);
        const item = allCatalog.find(c => c.id === p.modelId);
        const icon = item?.icon;
        const name = item?.name || `#${idx + 1}`;

        ctx.save();
        ctx.shadowColor = 'rgba(240, 192, 64, 0.3)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(240, 192, 64, 0.15)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(240, 192, 64, 0.6)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        if (icon) {
          ctx.font = '14px serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(icon, sp.x, sp.y);
        } else {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(240, 192, 64, 0.8)';
          ctx.fill();
        }

        this.drawLabel(ctx, name, sp.x, sp.y - 16, 'rgba(240, 192, 64, 0.85)');
      });
    },
    drawLabel(ctx, text, x, y, color) {
      ctx.save();
      ctx.font = '500 10px Inter, "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const m = ctx.measureText(text);
      const pw = 8;
      const tw = m.width + pw * 2;
      const th = 20;

      ctx.fillStyle = 'rgba(22, 24, 30, 0.6)';
      ctx.strokeStyle = color || 'rgba(240, 192, 64, 0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x - tw / 2, y - th / 2, tw, th, 10);
      } else {
        ctx.rect(x - tw / 2, y - th / 2, tw, th);
      }
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color || 'rgba(245, 245, 247, 0.9)';
      ctx.fillText(text, x, y);
      ctx.restore();
    },

    // ==================== 2D 交互 ====================
    onCanvasMouseDown(e) {
      const rect = this.canvas2d.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.placementMode && this.currentPlacementModelId) {
        const wp = this.toWorld(sx, sy);
        this.furniturePlacements.push({
          x: wp.x,
          y: wp.y,
          rotation: 0,
          modelId: this.currentPlacementModelId,
          scale: 1
        });
        this.render2D();
        return;
      }

      this.dragStart = { sx, sy, ox: this.offsetX, oy: this.offsetY };
    },
    onCanvasMouseMove(e) {
      if (!this.dragStart) return;
      const rect = this.canvas2d.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.offsetX = this.dragStart.ox + (sx - this.dragStart.sx);
      this.offsetY = this.dragStart.oy - (sy - this.dragStart.sy);
      this.render2D();
    },
    onCanvasMouseUp() {
      this.dragStart = null;
    },
    onCanvasDoubleClick() {
      if (this.floorPlan) {
        this.fitView();
        this.render2D();
      }
    },
    onCanvasWheel(e) {
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      const rect = this.canvas2d.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const wrap = this.canvas2d.parentElement;
      const h = wrap ? wrap.clientHeight : 600;

      const wx = (mx - this.offsetX) / this.canvasScale;
      const wy = (h - my - this.offsetY) / this.canvasScale;

      this.canvasScale *= factor;
      this.offsetX = mx - wx * this.canvasScale;
      this.offsetY = (h - my) - wy * this.canvasScale;
      this.render2D();
    },

    // ==================== 设备/家具选择 ====================
    onDeviceSelect(item) {
      if (this.currentPlacementModelId === item.id) {
        this.currentPlacementModelId = '';
        this.placementMode = false;
      } else {
        this.currentPlacementModelId = item.id;
        this.placementMode = true;
      }
    },
    onSettings() {
      // placeholder
    },

    // ==================== 步骤工具栏操作 ====================
    addDoorAtCenter() {
      if (!this.floorPlan?.bounds) return;
      const b = this.floorPlan.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const w = Math.max(b.width, b.height) * 0.06;
      this.detectedDoors.push({
        id: `door_manual_${Date.now()}`,
        center: { x: cx, y: cy },
        dir: { x: 1, y: 0 },
        width: w,
        type: 'door'
      });
      this.render2D();
    },
    addWindowAtCenter() {
      if (!this.floorPlan?.bounds) return;
      const b = this.floorPlan.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const w = Math.max(b.width, b.height) * 0.04;
      this.detectedWindows.push({
        id: `win_manual_${Date.now()}`,
        center: { x: cx, y: cy },
        dir: { x: 1, y: 0 },
        width: w,
        type: 'window'
      });
      this.render2D();
    },
    exitPlacementMode() {
      this.placementMode = false;
      this.currentPlacementModelId = '';
    },
    clearPlacements() {
      this.furniturePlacements = [];
      this.render2D();
    },
    switch3dMode(preview) {
      if (this.is3dPreview === preview) return;
      this.is3dPreview = preview;
      this.initThree();
    },
    backTo2D() {
      this.destroyThree();
      this.viewMode = '2d';
      const prevStep = Math.max(0, this.currentStep - 1);
      for (let i = prevStep; i < this.steps.length; i++) {
        this.steps[i].status = i === prevStep ? 'active' : 'pending';
      }
      for (let i = 0; i < prevStep; i++) {
        this.steps[i].status = 'completed';
      }
      this.currentStep = prevStep;
      this.$nextTick(() => this.scheduleFitViewAndRender());
    },

    // ==================== 流动动画 ====================
    syncFlowAnimation() {
      this.stopFlowAnimation();
      if (this.viewMode !== '2d' || !this.floorPlan?.walls?.length) return;
      this.flowAnimHandle = setInterval(() => {
        this.flowPhase2d += 0.055;
        this.render2D();
      }, 50);
    },
    stopFlowAnimation() {
      if (this.flowAnimHandle) {
        clearInterval(this.flowAnimHandle);
        this.flowAnimHandle = null;
      }
    },

    // ==================== 时钟 ====================
    refreshHudClock() {
      const d = new Date();
      this.hudTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    },

    // ==================== 3D 场景 ====================
    enter3D() {
      this.viewMode = '3d';
      this.$nextTick(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => this.initThree()));
      });
    },
    initThree() {
      this.destroyThree();
      const container = this.$refs.canvas3d;
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;

      const scene = new THREE.Scene();

      const { texture: bgTexture, canvas: bgCanvas, ctx: bgCtx } = createBackgroundTexture('dark');
      scene.background = bgTexture;

      const camera = new THREE.PerspectiveCamera(45, w / h, 0.01, 1000);
      camera.position.set(3, 4, 5);

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !this.is3dPreview;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.2;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 0.5;
      controls.maxDistance = 50;

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      scene.environment = pmremGenerator.fromScene(roomEnv).texture;

      const lights = setupLighting(scene, this.is3dPreview);

      const planData = {
        ...this.floorPlan,
        doors: this.detectedDoors || [],
        windows: this.detectedWindows || []
      };
      const model = buildFloorPlan3D(planData, { isPreview: this.is3dPreview });
      scene.add(model);

      // 完整渲染模式增加大地面
      if (!this.is3dPreview) {
        const groundGeo = new THREE.PlaneGeometry(20, 20);
        const groundMat = new THREE.MeshStandardMaterial({
          color: 0x2a2e35,
          roughness: 0.95,
          metalness: 0
        });
        const ground = new THREE.Mesh(groundGeo, groundMat);
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.005;
        ground.receiveShadow = true;
        scene.add(ground);
      }

      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const dist = maxDim * 2.2;
      camera.position.set(
        center.x + dist * 0.5,
        center.y + dist * 0.7,
        center.z + dist * 0.5
      );
      controls.target.copy(center);
      controls.update();

      const composer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        this.is3dPreview ? 0.25 : 0.1,
        0.4,
        this.is3dPreview ? 0.85 : 0.95
      );
      composer.addPass(bloomPass);

      if (!this.is3dPreview && this.furniturePlacements.length) {
        this.addFurnitureToScene(scene, model);
      }

      let animId = null;
      const animate = () => {
        animId = requestAnimationFrame(animate);
        controls.update();
        composer.render();
      };
      animate();

      this.three = {
        scene, camera, renderer, controls, composer,
        model, lights, animId, bgTexture, bgCanvas, bgCtx,
        pmremGenerator
      };
    },
    addFurnitureToScene(scene, model) {
      const loader = new GLTFLoader();
      const scaleVal = model.userData?.scaleVal || 1;
      const isMm = model.userData?.isMm;

      this.furniturePlacements.forEach(p => {
        const catItem = [...this.furnitureCatalog, ...this.windowCatalog, ...this.deviceCatalog]
          .find(c => c.id === p.modelId);
        if (!catItem?.path) return;

        loader.load(catItem.path, (gltf) => {
          const obj = gltf.scene;
          const px = p.x * scaleVal;
          const pz = -p.y * scaleVal;
          obj.position.set(px, 0, pz);
          obj.rotation.y = p.rotation || 0;
          const s = (p.scale || 1) * (isMm ? 0.001 : 1);
          obj.scale.setScalar(s);
          obj.traverse(child => {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
          scene.add(obj);
        }, undefined, (err) => {
          console.warn('家具加载失败:', catItem.path, err);
        });
      });
    },
    destroyThree() {
      if (!this.three) return;
      const t = this.three;
      if (t.animId) cancelAnimationFrame(t.animId);
      t.controls?.dispose();
      t.renderer?.dispose();
      t.composer?.dispose?.();
      t.pmremGenerator?.dispose();
      if (t.renderer?.domElement?.parentElement) {
        t.renderer.domElement.parentElement.removeChild(t.renderer.domElement);
      }
      this.three = null;
    }
  }
};
</script>

<style lang="scss">
* {
  box-sizing: border-box;
}

.floor-plan-editor {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: linear-gradient(135deg, #0d1117 0%, #161b22 50%, #0d1117 100%);
  color: #e6edf3;
  font-family: 'Inter', 'PingFang SC', system-ui, sans-serif;
  position: relative;
  overflow: hidden;
}

.editor-body {
  flex: 1;
  display: flex;
  min-height: 0;
  padding-top: 48px;
}

// ==================== 中央画布 ====================
.main-canvas-area {
  flex: 1;
  position: relative;
  min-width: 0;
  overflow: hidden;
}

.canvas-2d-wrap {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
}

.canvas-2d {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
}

.canvas-3d {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
}

// ==================== 上传区域 ====================
.upload-zone {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.3s;

  &:hover {
    background: rgba(240, 192, 64, 0.03);
  }

  &__content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
  }

  &__icon {
    color: rgba(240, 192, 64, 0.4);
    transition: color 0.3s;
  }

  &:hover &__icon {
    color: rgba(240, 192, 64, 0.7);
  }

  &__title {
    font-size: 18px;
    font-weight: 600;
    color: rgba(230, 237, 243, 0.8);
    margin: 0;
  }

  &__hint {
    font-size: 13px;
    color: rgba(139, 148, 158, 0.7);
    text-align: center;
    line-height: 1.6;
    margin: 0;
  }
}

// ==================== 加载覆盖层 ====================
.loading-overlay {
  position: absolute;
  inset: 0;
  background: rgba(13, 17, 23, 0.85);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 30;
}

.loading-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid rgba(240, 192, 64, 0.15);
  border-top-color: #f0c040;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.loading-stage {
  font-size: 14px;
  color: rgba(230, 237, 243, 0.85);
  font-weight: 500;
}

.loading-bar {
  width: 200px;
  height: 4px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 2px;
  overflow: hidden;
}

.loading-fill {
  height: 100%;
  background: linear-gradient(90deg, #f0c040, #f5d060);
  border-radius: 2px;
  transition: width 0.3s ease;
}

.loading-pct {
  font-size: 12px;
  color: rgba(139, 148, 158, 0.7);
  font-family: 'Barlow', monospace;
}

// ==================== 分析结果面板 ====================
.analysis-panel {
  position: absolute;
  top: 16px;
  left: 16px;
  z-index: 15;
  background: rgba(16, 20, 28, 0.92);
  backdrop-filter: blur(14px);
  border-radius: 12px;
  border: 1px solid rgba(240, 192, 64, 0.15);
  padding: 14px 18px;
  min-width: 200px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);

  &__title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: rgba(240, 192, 64, 0.9);
    margin-bottom: 12px;
    letter-spacing: 0.3px;
  }

  &__grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 16px;
  }

  &__meta {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    font-size: 11px;
    color: rgba(139, 148, 158, 0.65);
    font-family: 'Barlow', monospace;
  }

  &__warn {
    margin-top: 10px;
    padding: 8px 10px;
    background: rgba(224, 80, 80, 0.08);
    border: 1px solid rgba(224, 80, 80, 0.2);
    border-radius: 6px;
    font-size: 11px;
    color: rgba(224, 120, 120, 0.9);
    line-height: 1.5;
  }
}

.analysis-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;

  &__val {
    font-size: 22px;
    font-weight: 700;
    font-family: 'Barlow', 'Inter', monospace;
    color: #e6edf3;
    line-height: 1;
  }

  &__label {
    font-size: 11px;
    color: rgba(139, 148, 158, 0.7);
    letter-spacing: 0.2px;
  }
}

// ==================== 步骤工具栏 ====================
.step-toolbar {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 18px;
  background: rgba(22, 27, 34, 0.88);
  backdrop-filter: blur(12px);
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  z-index: 15;
  white-space: nowrap;

  &__hint {
    font-size: 12px;
    color: rgba(139, 148, 158, 0.8);
  }

  &__btn {
    padding: 5px 14px;
    font-size: 12px;
    font-weight: 500;
    border: 1px solid rgba(240, 192, 64, 0.35);
    border-radius: 6px;
    background: rgba(240, 192, 64, 0.08);
    color: #f0c040;
    cursor: pointer;
    transition: background 0.2s, border-color 0.2s;
    font-family: inherit;

    &:hover {
      background: rgba(240, 192, 64, 0.18);
      border-color: rgba(240, 192, 64, 0.6);
    }

    &--warn {
      color: #e0a030;
      border-color: rgba(224, 160, 48, 0.3);
      background: rgba(224, 160, 48, 0.06);
    }

    &--danger {
      color: #e05050;
      border-color: rgba(224, 80, 80, 0.3);
      background: rgba(224, 80, 80, 0.06);

      &:hover {
        background: rgba(224, 80, 80, 0.15);
        border-color: rgba(224, 80, 80, 0.5);
      }
    }
  }
}

// ==================== 3D 工具栏 ====================
.view-3d-toolbar {
  position: absolute;
  bottom: 20px;
  right: 20px;
  display: flex;
  gap: 8px;
  z-index: 15;
}

.view-3d-btn {
  padding: 8px 18px;
  font-size: 13px;
  font-weight: 500;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(22, 27, 34, 0.85);
  backdrop-filter: blur(8px);
  color: rgba(230, 237, 243, 0.75);
  cursor: pointer;
  transition: all 0.2s;
  font-family: inherit;

  &:hover {
    background: rgba(30, 35, 45, 0.95);
    border-color: rgba(255, 255, 255, 0.18);
    color: #e6edf3;
  }

  &--active {
    background: rgba(240, 192, 64, 0.15);
    border-color: rgba(240, 192, 64, 0.5);
    color: #f0c040;

    &:hover {
      background: rgba(240, 192, 64, 0.22);
    }
  }
}
</style>
