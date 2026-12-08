<template>
  <div class="indoor-dashboard" :class="`mood--${lightingMood}`" @click="closeDockMenu">
    <div ref="canvasWrap" class="indoor-dashboard__canvas-wrap">
      <div ref="canvasHost" class="indoor-dashboard__canvas" />

      <!-- 左上角精简环境状态 HUD（不遮挡画布） -->
      <header class="indoor-dashboard__hud">
        <div class="hud-brand">
          <div class="hud-title-row">
            <span class="hud-title">3D 未来家</span>
            <span class="hud-floor-badge">{{ currentFloorTitle }}</span>
            <span class="hud-mood-badge">{{ currentMoodLabel }}</span>
          </div>
          <div class="hud-meta">
            <span class="hud-temp">{{ displayTemp }}°</span>
            <div class="hud-meta-lines">
              <span class="hud-range">{{ currentFloorSubtitle }}</span>
              <span class="hud-light-summary">
                <i class="summary-dot" :class="{ active: litRoomCount > 0 }" />
                照明 {{ litRoomCount }}/{{ totalRoomCount }}
                <span class="summary-sep">·</span>
                <i class="summary-dot summary-dot--cyan" :class="{ active: activeDeviceCount > 0 }" />
                设备 {{ activeDeviceCount }}/{{ totalDeviceCount }}
              </span>
            </div>
          </div>
        </div>
      </header>

      <!-- 右上角极简入口：智控面板（独立全屏模式下隐藏返回关闭按钮） -->
      <div
        v-if="!loading && !loadError && currentApi"
        class="indoor-dashboard__top-actions"
        :class="{ 'indoor-dashboard__top-actions--edge': !closable }"
        @click.stop
      >
        <button
          type="button"
          class="top-pill"
          :class="{ 'top-pill--active': showLightPanel }"
          @click="toggleControlPanel"
        >
          <svg class="top-pill__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 4h11M2.5 8h11M2.5 12h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
            <circle cx="5.5" cy="4" r="1.4" fill="currentColor" />
            <circle cx="10.5" cy="8" r="1.4" fill="currentColor" />
            <circle cx="6.5" cy="12" r="1.4" fill="currentColor" />
          </svg>
          <span>{{ showLightPanel ? '收起智控' : '智控面板' }}</span>
        </button>
      </div>

      <!-- 右侧二级层级智控抽屉 -->
      <transition name="panel-slide">
        <RoomLightPanel
          v-if="showLightPanel && !loading && !loadError && currentApi"
          class="indoor-dashboard__light-panel"
          :model-api="currentApi"
          :room-states="roomStates"
          :device-states="deviceStates"
          :active-floor="activeFloor"
          :floors="floors"
          :exploded-view="explodedView"
          @select-floor="onSelectFloor"
          @toggle-exploded="onToggleExploded"
          @close="showLightPanel = false"
        />
      </transition>

      <!-- 底部居中极简空间坞（4 枚一级入口 -> 向上展开二级浮层菜单） -->
      <nav
        v-if="!loading && !loadError && currentApi"
        class="spatial-dock"
        aria-label="空间主控坞"
        @click.stop
      >
        <!-- 一级入口 1：楼层切换（二级弹出菜单） -->
        <div class="dock-slot">
          <transition name="dock-pop">
            <div v-if="activeDockMenu === 'floor'" class="dock-popover dock-popover--floor">
              <div class="dock-popover__head">
                <span>楼层预览</span>
                <span class="dock-popover__hint">点击切换</span>
              </div>
              <div class="dock-floor-list">
                <button
                  v-for="fl in dockFloors"
                  :key="fl.key"
                  type="button"
                  class="dock-floor-item"
                  :class="{ active: activeFloor === fl.key }"
                  @click="selectFloorFromDock(fl.key)"
                >
                  <span class="dock-floor-item__code">{{ fl.shortLabel }}</span>
                  <span class="dock-floor-item__info">
                    <span class="dock-floor-item__name">{{ fl.shortName }}</span>
                    <span class="dock-floor-item__meta">
                      {{ fl.litRooms }}/{{ fl.totalRooms }} 灯 · {{ fl.activeDevices }}/{{ fl.totalDevices }} 设备
                    </span>
                  </span>
                  <span class="dock-floor-item__dot" :class="{ on: fl.litRooms > 0 }" />
                </button>
              </div>
              <div class="dock-popover__sep" />
              <div class="dock-building-row">
                <button
                  type="button"
                  class="dock-chip-btn"
                  :class="{ active: activeFloor === 'all' && !explodedView }"
                  @click="selectFullBuilding(false)"
                >
                  全栋叠合
                </button>
                <button
                  type="button"
                  class="dock-chip-btn dock-chip-btn--cyan"
                  :class="{ active: activeFloor === 'all' && explodedView }"
                  @click="selectFullBuilding(true)"
                >
                  三层展开
                </button>
              </div>
            </div>
          </transition>

          <button
            type="button"
            class="dock-btn"
            :class="{ 'dock-btn--open': activeDockMenu === 'floor' }"
            @click="toggleDockMenu('floor')"
          >
            <svg class="dock-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2.2L2 5.4 8 8.6 14 5.4 8 2.2zM2 8.6L8 11.8 14 8.6M2 11.4L8 14.4 14 11.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span class="dock-btn__text">{{ dockFloorLabel }}</span>
            <span class="dock-btn__caret">▾</span>
          </button>
        </div>

        <span class="dock-divider" />

        <!-- 一级入口 2：空间聚焦（二级房间网格菜单） -->
        <div class="dock-slot">
          <transition name="dock-pop">
            <div v-if="activeDockMenu === 'rooms'" class="dock-popover dock-popover--rooms">
              <div class="dock-popover__head">
                <span>{{ activeFloor === 'all' ? '全栋视角' : `${currentFloorShort} 空间聚焦` }}</span>
                <button type="button" class="dock-reset-btn" @click="focusOverviewFromDock">
                  重置全景
                </button>
              </div>

              <div v-if="activeFloor !== 'all'" class="dock-room-grid">
                <div
                  v-for="room in roomStates"
                  :key="room.key"
                  class="dock-room-cell"
                  :class="{ active: activeTab === room.key }"
                  @click="focusRoomFromDock(room.key)"
                >
                  <span class="dock-room-cell__label">{{ room.label }}</span>
                  <button
                    type="button"
                    class="dock-room-cell__lamp"
                    :class="{ on: room.intensity > 0.02 }"
                    title="快捷开关此房间灯光"
                    @click.stop="toggleRoomFromDock(room.key)"
                  />
                </div>
              </div>

              <div v-else class="dock-room-grid">
                <button
                  v-for="fl in dockFloors"
                  :key="fl.key"
                  type="button"
                  class="dock-room-cell"
                  @click="selectFloorFromDock(fl.key)"
                >
                  <span class="dock-room-cell__label">{{ fl.shortLabel }} {{ fl.shortName }}</span>
                  <span class="dock-room-cell__lamp" :class="{ on: fl.litRooms > 0 }" />
                </button>
              </div>
            </div>
          </transition>

          <button
            type="button"
            class="dock-btn"
            :class="{ 'dock-btn--open': activeDockMenu === 'rooms' }"
            @click="toggleDockMenu('rooms')"
          >
            <svg class="dock-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.35" />
              <circle cx="8" cy="8" r="1.6" fill="currentColor" />
            </svg>
            <span class="dock-btn__text">{{ activeRoomLabel }}</span>
            <span class="dock-btn__caret">▾</span>
          </button>
        </div>

        <span class="dock-divider" />

        <!-- 一级入口 3：场景与视图设置（二级聚合菜单：昼夜氛围 / 墙体剖切 / 镜头与标签） -->
        <div class="dock-slot">
          <transition name="dock-pop">
            <div v-if="activeDockMenu === 'scene'" class="dock-popover dock-popover--scene">
              <div class="dock-popover__head">
                <span>场景与视图</span>
                <span class="dock-popover__hint">{{ currentMoodLabel }}</span>
              </div>

              <div class="scene-group">
                <span class="scene-group__label">昼夜氛围</span>
                <div class="scene-seg">
                  <button
                    v-for="m in moodOptions"
                    :key="m.key"
                    type="button"
                    class="scene-seg__btn"
                    :class="{ active: lightingMood === m.key }"
                    @click="onMood(m.key)"
                  >
                    {{ m.label }}
                  </button>
                </div>
              </div>

              <div class="scene-group">
                <span class="scene-group__label">墙体剖切</span>
                <div class="scene-seg">
                  <button
                    v-for="w in wallOptions"
                    :key="w.key"
                    type="button"
                    class="scene-seg__btn"
                    :class="{ active: wallMode === w.key }"
                    @click="onWallMode(w.key)"
                  >
                    {{ w.shortLabel }}
                  </button>
                </div>
              </div>

              <div class="dock-popover__sep" />

              <div class="scene-toggle-row" @click="onCameraMode(cameraMode === 'perspective' ? 'ortho' : 'perspective')">
                <span>等轴测正交镜头</span>
                <span class="dock-switch" :class="{ on: cameraMode === 'ortho' }">
                  <i />
                </span>
              </div>

              <div class="scene-toggle-row" @click="onToggleLabels">
                <span>3D 房间悬浮标签</span>
                <span class="dock-switch" :class="{ on: showLabels }">
                  <i />
                </span>
              </div>
            </div>
          </transition>

          <button
            type="button"
            class="dock-btn"
            :class="{ 'dock-btn--open': activeDockMenu === 'scene' }"
            @click="toggleDockMenu('scene')"
          >
            <svg class="dock-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M9.8 2.4a5.6 5.6 0 1 0 3.8 9.2A4.8 4.8 0 0 1 9.8 2.4z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
            </svg>
            <span class="dock-btn__text">场景 · {{ currentMoodShort }}</span>
            <span class="dock-btn__caret">▾</span>
          </button>
        </div>

        <span class="dock-divider" />

        <!-- 一级入口 4：智控抽屉快捷开关 -->
        <button
          type="button"
          class="dock-btn dock-btn--accent"
          :class="{ 'dock-btn--open': showLightPanel }"
          @click="toggleControlPanel"
        >
          <svg class="dock-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.3v1.6M8 12.1v1.6M3.9 3.9l1.1 1.1M11 11l1.1 1.1M2.3 8h1.6M12.1 8h1.6M3.9 12.1L5 11M11 5l1.1-1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <circle cx="8" cy="8" r="2.4" fill="none" stroke="currentColor" stroke-width="1.35" />
          </svg>
          <span class="dock-btn__text">灯光与家具</span>
        </button>
      </nav>

      <div v-if="loadError" class="indoor-dashboard__error">
        <p>三层精装模型加载失败</p>
        <p v-if="loadErrorMessage" class="indoor-dashboard__error-tech">{{ loadErrorMessage }}</p>
        <p class="indoor-dashboard__error-hint">
          请确认 <code>public/room/室内.glb</code>、<code>室内_2F.glb</code>、<code>室内_3F.glb</code> 存在，
          且 <code>public/threeFile/gltf/</code> Draco 解码器可用。
        </p>
        <button v-if="closable" type="button" class="dock-btn" @click="$emit('close')">返回</button>
      </div>

      <div v-if="loading" class="indoor-dashboard__loading">
        <div class="loading-line">{{ loadStage }}</div>
        <div class="loading-bar"><div class="loading-fill" :style="{ width: loadProgress + '%' }" /></div>
      </div>
    </div>

    <button v-if="closable" type="button" class="indoor-dashboard__close" title="关闭" @click="$emit('close')">×</button>
  </div>
</template>

<script>
import IndoorDashboardRenderer, { WALL_MODES } from './renderIndoorDashboard';
import RoomLightPanel from '../practice/panel/RoomLightPanel.vue';

let api = null;

const FLOOR_SHORT_NAMES = {
  f1: '餐客居家',
  f2: '全景套房',
  f3: '星空露台',
};

const WALL_SHORT_LABELS = {
  solid: '实体墙',
  half: '半墙剖切',
  translucent: '半透视',
};

export default {
  name: 'IndoorSmartHomeView',
  components: {
    RoomLightPanel,
  },
  props: {
    closable: { type: Boolean, default: true },
  },
  data() {
    return {
      loading: true,
      loadError: false,
      loadErrorMessage: '',
      loadProgress: 0,
      loadStage: '准备中',
      activeFloor: 'f2',
      explodedView: false,
      activeTab: 'all',
      activeDockMenu: '',
      currentApi: null,
      showLightPanel: typeof window === 'undefined' ? true : window.innerWidth >= 960,
      lightingMood: 'night',
      wallMode: 'solid',
      cameraMode: 'perspective',
      showLabels: true,
      floors: [],
      roomStates: [],
      deviceStates: [],
      displayTemp: 22,
      humidity: 52,
      moodOptions: [
        { key: 'night', label: '夜晚' },
        { key: 'dusk', label: '黄昏' },
        { key: 'day', label: '白天' },
      ],
      wallOptions: WALL_MODES.map((w) => ({
        ...w,
        shortLabel: WALL_SHORT_LABELS[w.key] || w.label,
      })),
    };
  },
  computed: {
    currentMoodLabel() {
      const map = {
        night: '夜晚温馨氛围',
        dusk: '黄昏暖阳氛围',
        day: '晴朗日景模式',
      };
      return map[this.lightingMood] || '夜晚温馨氛围';
    },
    currentMoodShort() {
      const found = this.moodOptions.find((m) => m.key === this.lightingMood);
      return found ? found.label : '夜晚';
    },
    currentFloorObj() {
      return this.floors.find((f) => f.key === this.activeFloor) || null;
    },
    currentFloorShort() {
      if (this.activeFloor === 'all') return '全栋';
      return this.currentFloorObj ? this.currentFloorObj.shortLabel : '2F';
    },
    dockFloorLabel() {
      if (this.activeFloor === 'all') return this.explodedView ? '全栋 · 展开' : '全栋 · 叠合';
      const name = FLOOR_SHORT_NAMES[this.activeFloor] || '';
      return `${this.currentFloorShort} ${name}`;
    },
    activeRoomLabel() {
      if (this.activeFloor === 'all') return '空间跳转';
      if (this.activeTab === 'all') return '空间全景';
      const found = this.roomStates.find((r) => r.key === this.activeTab);
      return found ? found.label : '空间全景';
    },
    currentFloorTitle() {
      if (this.activeFloor === 'all') {
        return this.explodedView ? '三层分层展开视图' : '三层全栋建筑总览';
      }
      return this.currentFloorObj ? this.currentFloorObj.label : '二层 · 全景套房与影院';
    },
    currentFloorSubtitle() {
      if (this.activeFloor === 'all') {
        return `1F 餐客居家 · 2F 全景套房 · 3F 星空露台 · 湿度 ${this.humidity}%`;
      }
      return this.currentFloorObj
        ? `${this.currentFloorObj.subtitle} · 湿度 ${this.humidity}%`
        : `室内湿度 ${this.humidity}%`;
    },
    dockFloors() {
      return [...this.floors]
        .reverse()
        .map((f) => ({
          ...f,
          shortName: FLOOR_SHORT_NAMES[f.key] || f.shortLabel,
        }));
    },
    totalRoomCount() {
      return this.roomStates.length;
    },
    litRoomCount() {
      return this.roomStates.filter((r) => (r.intensity || 0) > 0.02).length;
    },
    totalDeviceCount() {
      return this.deviceStates.length;
    },
    activeDeviceCount() {
      return this.deviceStates.filter((d) => Boolean(d.isOn)).length;
    },
  },
  mounted() {
    this.bootstrap();
  },
  beforeDestroy() {
    if (api) {
      api.dispose();
      api = null;
    }
    this.currentApi = null;
  },
  methods: {
    refreshFloorSummaries() {
      if (api && typeof api.getFloors === 'function') {
        this.floors = api.getFloors();
      }
    },
    async bootstrap() {
      this.loading = true;
      this.loadError = false;
      this.loadErrorMessage = '';
      this.currentApi = null;
      await this.$nextTick();
      const el = this.$refs.canvasHost;
      if (!el) return;
      el.innerHTML = '';
      const hostId = `indoor-dashboard-canvas-${Date.now()}`;
      el.id = hostId;

      api = new IndoorDashboardRenderer(`#${hostId}`, { initialFloor: 'f2' });
      api.onFloorChange = (floorKey) => {
        this.activeFloor = floorKey;
        this.activeTab = 'all';
        this.explodedView = api ? api.getExplodedView() : false;
        this.refreshFloorSummaries();
      };
      api.onRoomChange = (key) => {
        this.activeTab = key;
      };
      api.onLightChange = (list) => {
        this.roomStates = list;
        this.refreshFloorSummaries();
      };
      api.onDeviceChange = (list) => {
        this.deviceStates = list;
        this.refreshFloorSummaries();
      };
      api.onMoodChange = (mood) => {
        this.lightingMood = mood;
      };
      api.modelProgressCallback = ({ progress, stage }) => {
        this.loadProgress = progress ?? 0;
        if (stage) this.loadStage = stage;
      };

      try {
        await api.init();
        this.currentApi = api;
        this.floors = api.getFloors();
        this.activeFloor = api.getActiveFloor();
        this.explodedView = api.getExplodedView();
        this.lightingMood = api.getLightingMood();
        this.wallMode = api.getWallMode();
        this.cameraMode = api.getCameraMode();
        this.roomStates = api.getRoomList();
        this.deviceStates = api.getDeviceList();
        this.loading = false;
        requestAnimationFrame(() => api && api.syncSize());
      } catch (e) {
        console.error(e);
        this.loading = false;
        this.loadError = true;
        this.currentApi = null;
        this.loadErrorMessage = (e && (e.message || String(e))) || '未知错误';
      }
    },
    toggleDockMenu(menuName) {
      this.activeDockMenu = this.activeDockMenu === menuName ? '' : menuName;
    },
    closeDockMenu() {
      this.activeDockMenu = '';
    },
    toggleControlPanel() {
      this.activeDockMenu = '';
      this.showLightPanel = !this.showLightPanel;
    },
    selectFloorFromDock(floorKey) {
      this.activeDockMenu = '';
      this.onSelectFloor(floorKey);
    },
    selectFullBuilding(exploded) {
      this.activeDockMenu = '';
      if (this.activeFloor !== 'all') {
        this.onSelectFloor('all');
      }
      this.onToggleExploded(exploded);
    },
    focusRoomFromDock(roomKey) {
      this.activeDockMenu = '';
      this.onTab(roomKey);
    },
    focusOverviewFromDock() {
      this.activeDockMenu = '';
      this.onTab('all');
    },
    toggleRoomFromDock(roomKey) {
      if (api && typeof api.toggleRoomLight === 'function') {
        api.toggleRoomLight(roomKey);
      }
    },
    onSelectFloor(floorKey) {
      if (this.activeFloor === floorKey && api) {
        api.focusRoom('all');
        return;
      }
      this.activeFloor = floorKey;
      this.activeTab = 'all';
      if (api && api.setActiveFloor) api.setActiveFloor(floorKey);
    },
    onToggleExploded(enabled) {
      this.explodedView = Boolean(enabled);
      if (api && api.setExplodedView) api.setExplodedView(this.explodedView);
    },
    onTab(key) {
      this.activeTab = key;
      if (api && api.setActiveTab) api.setActiveTab(key);
      if (api && api.focusRoom) api.focusRoom(key);
    },
    onMood(moodKey) {
      this.lightingMood = moodKey;
      if (api && api.setLightingMood) api.setLightingMood(moodKey);
    },
    onWallMode(modeKey) {
      this.wallMode = modeKey;
      if (api && api.setWallMode) api.setWallMode(modeKey);
    },
    onCameraMode(mode) {
      this.cameraMode = mode;
      if (api && api.setCameraMode) api.setCameraMode(mode);
    },
    onToggleLabels() {
      this.showLabels = !this.showLabels;
      if (api && api.setLabelsVisible) api.setLabelsVisible(this.showLabels);
    },
  },
};
</script>

<style scoped lang="scss">
$ease: cubic-bezier(0.22, 1, 0.36, 1);

.indoor-dashboard {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: linear-gradient(180deg, #070b14 0%, #131c30 42%, #243352 78%, #324468 100%);
  font-family: 'Inter', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif;

  &__canvas-wrap {
    position: relative;
    width: 100%;
    height: 100%;
  }

  &__canvas {
    position: relative;
    width: 100%;
    height: 100%;
    display: block;
  }

  &__hud {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 3;
    padding: 18px 24px 22px;
    text-align: left;
    pointer-events: none;
    background: linear-gradient(180deg, rgba(6, 10, 18, 0.72) 0%, rgba(6, 10, 18, 0.16) 65%, transparent 100%);
  }

  &__top-actions {
    position: absolute;
    top: 17px;
    right: 66px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 8px;
    pointer-events: auto;

    &--edge {
      right: 20px;
    }
  }

  &__light-panel {
    position: absolute;
    right: 20px;
    top: 66px;
    z-index: 6;
    pointer-events: auto;
  }

  &__close {
    position: absolute;
    top: 16px;
    right: 18px;
    z-index: 7;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: rgba(14, 20, 30, 0.76);
    color: rgba(244, 238, 228, 0.9);
    font-size: 21px;
    line-height: 1;
    cursor: pointer;
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    transition: background 0.2s, border-color 0.2s, transform 0.2s;

    &:hover {
      background: rgba(45, 58, 76, 0.88);
      border-color: rgba(255, 212, 138, 0.5);
      transform: scale(1.04);
    }
  }

  &__loading {
    position: absolute;
    inset: 0;
    z-index: 9;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: rgba(7, 11, 18, 0.88);
    backdrop-filter: blur(8px);
    gap: 14px;
  }

  &__error {
    position: absolute;
    inset: 0;
    z-index: 9;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    background: rgba(8, 12, 20, 0.92);
    color: rgba(255, 255, 255, 0.92);
    padding: 24px;

    p {
      margin: 0;
      max-width: 440px;
      line-height: 1.5;
    }
  }

  &__error-tech {
    font-size: 12px;
    font-family: ui-monospace, 'Cascadia Code', 'Consolas', monospace;
    color: rgba(255, 200, 175, 0.92);
    text-align: center;
    word-break: break-word;
    max-width: min(92vw, 520px) !important;
  }

  &__error-hint {
    font-size: 13px;
    color: rgba(200, 214, 234, 0.78);

    code {
      font-size: 12px;
      padding: 2px 6px;
      background: rgba(0, 0, 0, 0.4);
      border-radius: 4px;
    }
  }
}

.top-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 214, 150, 0.28);
  background: rgba(13, 19, 29, 0.78);
  color: rgba(244, 234, 214, 0.92);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
  transition: background 0.2s, border-color 0.2s, color 0.2s;

  &__icon {
    width: 14px;
    height: 14px;
  }

  &:hover,
  &--active {
    background: rgba(255, 192, 102, 0.2);
    border-color: rgba(255, 214, 146, 0.62);
    color: #ffe4ad;
  }
}

/* 底部居中空间主控坞 */
.spatial-dock {
  position: absolute;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border-radius: 16px;
  background: rgba(11, 17, 27, 0.84);
  border: 1px solid rgba(255, 214, 150, 0.24);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.54), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  pointer-events: auto;
}

.dock-slot {
  position: relative;
}

.dock-divider {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.1);
}

.dock-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 13px;
  border-radius: 11px;
  border: 1px solid transparent;
  background: transparent;
  color: rgba(226, 232, 242, 0.9);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, color 0.2s;

  &__icon {
    width: 15px;
    height: 15px;
    opacity: 0.86;
    flex-shrink: 0;
  }

  &__caret {
    font-size: 10px;
    opacity: 0.6;
  }

  &:hover {
    background: rgba(255, 255, 255, 0.07);
    color: #fff6e5;
  }

  &--open {
    background: rgba(255, 194, 106, 0.2);
    border-color: rgba(255, 212, 138, 0.48);
    color: #ffe3ab;
  }

  &--accent {
    color: #ffd996;
  }
}

/* 底部坞向上弹出的二级菜单 */
.dock-popover {
  position: absolute;
  bottom: calc(100% + 12px);
  left: 50%;
  transform: translateX(-50%);
  padding: 10px;
  border-radius: 14px;
  background: rgba(10, 15, 24, 0.94);
  border: 1px solid rgba(255, 214, 150, 0.28);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.07);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  text-align: left;

  &--floor {
    width: 248px;
  }

  &--rooms {
    width: 266px;
  }

  &--scene {
    width: 256px;
  }

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    color: rgba(255, 214, 150, 0.88);
    padding: 0 4px 8px;
  }

  &__hint {
    font-size: 10px;
    font-weight: 400;
    color: rgba(182, 196, 216, 0.66);
  }

  &__sep {
    height: 1px;
    background: rgba(255, 255, 255, 0.08);
    margin: 8px 2px;
  }
}

.dock-floor-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dock-floor-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 9px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(255, 255, 255, 0.03);
  color: rgba(232, 236, 244, 0.9);
  cursor: pointer;
  text-align: left;
  transition: background 0.18s, border-color 0.18s;

  &:hover {
    background: rgba(255, 200, 118, 0.1);
    border-color: rgba(255, 210, 136, 0.3);
  }

  &.active {
    background: rgba(255, 192, 102, 0.2);
    border-color: rgba(255, 212, 138, 0.6);
    color: #ffe4b0;
  }

  &__code {
    min-width: 30px;
    text-align: center;
    font-size: 12px;
    font-weight: 700;
    padding: 3px 5px;
    border-radius: 6px;
    background: rgba(255, 200, 118, 0.16);
    color: #ffd894;
  }

  &__info {
    display: flex;
    flex-direction: column;
    gap: 1px;
    flex: 1;
  }

  &__name {
    font-size: 12px;
    font-weight: 600;
  }

  &__meta {
    font-size: 10px;
    color: rgba(182, 196, 216, 0.72);
  }

  &__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: rgba(148, 163, 184, 0.35);

    &.on {
      background: #ffcb7d;
      box-shadow: 0 0 8px rgba(255, 203, 125, 0.9);
    }
  }
}

.dock-building-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.dock-chip-btn {
  padding: 7px 8px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 500;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(220, 228, 240, 0.86);
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s, color 0.18s;

  &:hover,
  &.active {
    background: rgba(255, 196, 108, 0.2);
    border-color: rgba(255, 212, 138, 0.56);
    color: #ffe3aa;
  }

  &--cyan:hover,
  &--cyan.active {
    background: rgba(64, 178, 250, 0.24);
    border-color: rgba(114, 212, 255, 0.65);
    color: #daf5ff;
  }
}

.dock-reset-btn {
  padding: 2px 7px;
  font-size: 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 212, 138, 0.32);
  background: rgba(255, 198, 112, 0.12);
  color: #ffd996;
  cursor: pointer;

  &:hover {
    background: rgba(255, 198, 112, 0.24);
  }
}

.dock-room-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.dock-room-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 9px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.035);
  color: rgba(232, 236, 244, 0.9);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s;

  &:hover {
    background: rgba(255, 200, 118, 0.12);
    border-color: rgba(255, 210, 136, 0.34);
  }

  &.active {
    background: rgba(255, 192, 102, 0.2);
    border-color: rgba(255, 212, 138, 0.62);
    color: #ffe4b0;
  }

  &__label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__lamp {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.2);
    background: rgba(148, 163, 184, 0.35);
    padding: 0;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.2s, box-shadow 0.2s;

    &.on {
      background: #ffcb7d;
      border-color: #fff2cf;
      box-shadow: 0 0 8px rgba(255, 203, 125, 0.95);
    }
  }
}

.scene-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 8px;

  &__label {
    font-size: 10px;
    color: rgba(190, 204, 224, 0.72);
    padding-left: 2px;
  }
}

.scene-seg {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);

  &__btn {
    padding: 5px 0;
    font-size: 11px;
    font-weight: 500;
    color: rgba(212, 222, 236, 0.78);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.18s, color 0.18s, border-color 0.18s;

    &:hover {
      color: #fff4df;
      background: rgba(255, 255, 255, 0.07);
    }

    &.active {
      color: #ffe2aa;
      background: rgba(255, 192, 102, 0.22);
      border-color: rgba(255, 210, 134, 0.5);
    }
  }
}

.scene-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 6px;
  border-radius: 8px;
  font-size: 12px;
  color: rgba(230, 236, 244, 0.88);
  cursor: pointer;
  transition: background 0.18s;

  &:hover {
    background: rgba(255, 255, 255, 0.06);
  }
}

.dock-switch {
  position: relative;
  width: 32px;
  height: 18px;
  border-radius: 999px;
  background: rgba(54, 64, 82, 0.8);
  border: 1px solid rgba(180, 194, 214, 0.25);
  transition: background 0.2s, border-color 0.2s;

  i {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: rgba(232, 238, 246, 0.92);
    transition: transform 0.2s $ease;
  }

  &.on {
    background: rgba(255, 198, 112, 0.34);
    border-color: rgba(255, 212, 138, 0.82);

    i {
      transform: translateX(14px);
      background: #fff8e8;
    }
  }
}

/* 左上角 HUD 排版 */
.hud-brand {
  display: inline-flex;
  flex-direction: column;
  gap: 7px;
}

.hud-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.hud-title {
  font-size: 19px;
  font-weight: 600;
  color: #f9f4eb;
  letter-spacing: 1.5px;
}

.hud-floor-badge {
  font-size: 11px;
  font-weight: 600;
  color: #e8f6ff;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(74, 174, 245, 0.18);
  border: 1px solid rgba(114, 204, 255, 0.42);
}

.hud-mood-badge {
  font-size: 11px;
  font-weight: 500;
  color: #ffd794;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(255, 198, 112, 0.14);
  border: 1px solid rgba(255, 204, 122, 0.34);
}

.hud-meta {
  display: flex;
  align-items: center;
  gap: 12px;
}

.hud-temp {
  font-size: 30px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1;
  text-shadow: 0 2px 16px rgba(255, 205, 130, 0.22);
}

.hud-meta-lines {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11.5px;
  color: rgba(204, 218, 236, 0.8);
}

.hud-light-summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: rgba(246, 224, 180, 0.9);
}

.summary-sep {
  opacity: 0.45;
  margin: 0 2px;
}

.summary-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(148, 163, 184, 0.48);

  &.active {
    background: #ffcb7d;
    box-shadow: 0 0 8px rgba(255, 203, 125, 0.85);
  }

  &--cyan.active {
    background: #5ce0ff;
    box-shadow: 0 0 8px rgba(92, 224, 255, 0.85);
  }
}

.loading-line {
  color: rgba(248, 242, 230, 0.92);
  font-size: 14px;
  letter-spacing: 0.5px;
}

.loading-bar {
  width: 248px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.loading-fill {
  height: 100%;
  background: linear-gradient(90deg, #ffae52, #ffe09e);
  transition: width 0.2s ease;
}

.dock-pop-enter-active,
.dock-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.22s $ease;
}

.dock-pop-enter,
.dock-pop-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(8px) scale(0.97);
}

.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: opacity 0.22s ease, transform 0.26s $ease;
}

.panel-slide-enter,
.panel-slide-leave-to {
  opacity: 0;
  transform: translateX(18px);
}
</style>
