<template>
  <div class="smart-panel" @click.stop>
    <!-- 顶部栏：楼层二级下拉 + 收起 -->
    <div class="smart-panel__header">
      <div class="header-left">
        <span class="panel-kicker">{{ hasMultiFloor ? `SMART VILLA · ${currentFloorBadge}` : 'LIGHTING' }}</span>

        <div v-if="hasMultiFloor" class="dropdown-anchor">
          <button
            type="button"
            class="floor-trigger"
            :class="{ open: openMenu === 'floor' }"
            @click="toggleMenu('floor')"
          >
            <span class="floor-trigger__code">{{ currentFloorBadge }}</span>
            <span class="floor-trigger__title">{{ currentFloorShortTitle }}</span>
            <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>

          <!-- 二级菜单：楼层选择 -->
          <transition name="menu-pop">
            <div v-if="openMenu === 'floor'" class="submenu-popover submenu-popover--left">
              <div class="submenu-title">切换楼层预览</div>
              <button
                v-for="fl in floorMenuItems"
                :key="fl.key"
                type="button"
                class="submenu-item"
                :class="{ active: currentFloor === fl.key }"
                @click="selectFloor(fl.key)"
              >
                <span class="submenu-item__badge">{{ fl.shortLabel }}</span>
                <span class="submenu-item__main">
                  <span class="submenu-item__label">{{ fl.menuTitle }}</span>
                  <span class="submenu-item__sub">{{ fl.meta }}</span>
                </span>
                <span v-if="currentFloor === fl.key" class="submenu-item__check">✓</span>
              </button>

              <div class="submenu-sep" />
              <button
                type="button"
                class="submenu-item submenu-item--action"
                :class="{ active: currentFloor === 'all' && explodedView }"
                @click="toggleExplodedFromMenu"
              >
                <span class="submenu-item__badge submenu-item__badge--cyan">3D</span>
                <span class="submenu-item__main">
                  <span class="submenu-item__label">{{ explodedView && currentFloor === 'all' ? '合并三层叠态' : '全栋分层展开' }}</span>
                  <span class="submenu-item__sub">同时查看三层差异化布局</span>
                </span>
              </button>
            </div>
          </transition>
        </div>

        <span v-else class="panel-title-plain">全屋灯光调光</span>
      </div>

      <button type="button" class="icon-btn" title="收起面板" @click="$emit('close')">
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="M3.5 3.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <!-- 一级分类页签：灯光控制 / 家具设备 -->
    <div v-if="hasDevices" class="primary-tabs">
      <button
        type="button"
        class="primary-tab"
        :class="{ active: activePanelTab === 'lights' }"
        @click="switchPrimaryTab('lights')"
      >
        <span>灯光控制</span>
        <span class="tab-count">{{ litRoomCount }}/{{ rooms.length }}</span>
      </button>
      <button
        type="button"
        class="primary-tab"
        :class="{ active: activePanelTab === 'devices' }"
        @click="switchPrimaryTab('devices')"
      >
        <span>家具设备</span>
        <span class="tab-count tab-count--cyan">{{ activeDeviceCount }}/{{ devices.length }}</span>
      </button>
    </div>

    <!-- ==================== 一级视图：灯光控制 ==================== -->
    <div v-show="activePanelTab === 'lights' || !hasDevices" class="panel-section">
      <!-- 二级快捷工具栏：色温下拉 + 批量控制下拉 -->
      <div class="subbar">
        <div v-if="supportsColorTemp" class="dropdown-anchor">
          <button
            type="button"
            class="subbar-trigger"
            :class="{ open: openMenu === 'temp' }"
            @click="toggleMenu('temp')"
          >
            <span class="swatch-dot" :style="{ background: activeTempPreset.css }" />
            <span>色温 · {{ activeTempPreset.shortLabel }}</span>
            <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>

          <transition name="menu-pop">
            <div v-if="openMenu === 'temp'" class="submenu-popover submenu-popover--left submenu-popover--compact">
              <div class="submenu-title">{{ currentFloorBadge }} 统一色温</div>
              <button
                v-for="preset in colorTempPresets"
                :key="preset.key"
                type="button"
                class="submenu-item"
                :class="{ active: activeTempKey === preset.key }"
                @click="applyColorTemp(preset)"
              >
                <span class="swatch-dot swatch-dot--lg" :style="{ background: preset.css }" />
                <span class="submenu-item__main">
                  <span class="submenu-item__label">{{ preset.label }}</span>
                </span>
                <span v-if="activeTempKey === preset.key" class="submenu-item__check">✓</span>
              </button>
            </div>
          </transition>
        </div>

        <div class="dropdown-anchor">
          <button
            type="button"
            class="subbar-trigger"
            :class="{ open: openMenu === 'lightBatch' }"
            @click="toggleMenu('lightBatch')"
          >
            <span>批量调光</span>
            <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>

          <transition name="menu-pop">
            <div v-if="openMenu === 'lightBatch'" class="submenu-popover submenu-popover--right submenu-popover--compact">
              <div class="submenu-title">{{ currentFloorBadge }} 灯光批控</div>
              <button type="button" class="submenu-item" @click="runBatchLight(1)">
                <span class="submenu-item__dot submenu-item__dot--bright" />
                <span class="submenu-item__label">全部满亮 (100%)</span>
              </button>
              <button type="button" class="submenu-item" @click="runBatchLight(0.45)">
                <span class="submenu-item__dot submenu-item__dot--mid" />
                <span class="submenu-item__label">柔和氛围 (45%)</span>
              </button>
              <button type="button" class="submenu-item" @click="runBatchLight(0)">
                <span class="submenu-item__dot submenu-item__dot--off" />
                <span class="submenu-item__label">全部关闭 (0%)</span>
              </button>
            </div>
          </transition>
        </div>
      </div>

      <!-- 一级房间列表 + 点击展开二级精密调光菜单 -->
      <div class="scroll-body">
        <div
          v-for="room in rooms"
          :key="room.key"
          class="accordion-card"
          :class="{
            'accordion-card--lit': room.intensity > 0.02,
            'accordion-card--open': expandedRoomKey === room.key,
          }"
        >
          <div class="room-head" @click="toggleRoomExpand(room.key)">
            <div class="room-head__left">
              <span
                class="status-dot"
                :style="{
                  background: room.intensity > 0.02 ? colorCss(room.colorHex) : 'rgba(148,163,184,0.35)',
                  boxShadow: room.intensity > 0.02 ? `0 0 8px ${colorCss(room.colorHex)}` : 'none',
                }"
              />
              <span v-if="currentFloor === 'all' && room.floorShort" class="mini-floor-tag">
                {{ room.floorShort }}
              </span>
              <span class="room-head__name">{{ room.label }}</span>
            </div>

            <div class="room-head__right">
              <span class="room-head__pct" :class="valClass(room)">
                {{ toPercent(room) > 0 ? `${toPercent(room)}%` : '休眠' }}
              </span>
              <button
                type="button"
                role="switch"
                class="mini-switch"
                :class="{ 'mini-switch--on': room.intensity > 0.02 }"
                :aria-checked="room.intensity > 0.02 ? 'true' : 'false'"
                @click.stop="quickToggleRoom(room)"
              >
                <span class="mini-switch__knob" />
              </button>
              <svg
                class="chevron chevron--row"
                :class="{ rotated: expandedRoomKey === room.key }"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
          </div>

          <!-- 二级菜单：单房间精密亮度滑块 + 快捷档位 + 视角聚焦 -->
          <transition name="expand">
            <div v-if="expandedRoomKey === room.key" class="room-submenu">
              <div class="slider-row">
                <span class="slider-row__label">亮度</span>
                <div class="slider-track" :style="sliderTrackStyle(room)">
                  <input
                    type="range"
                    class="brightness-slider"
                    min="0"
                    :max="room.maxIntensity"
                    step="0.05"
                    :value="room.intensity"
                    @input="onChange(room.key, $event)"
                  />
                </div>
                <span class="slider-row__val">{{ toPercent(room) }}%</span>
              </div>

              <div class="room-submenu__actions">
                <div class="preset-pills">
                  <button
                    type="button"
                    class="preset-pill"
                    :class="{ active: toPercent(room) === 0 }"
                    @click="setVal(room.key, 0)"
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    class="preset-pill"
                    :class="{ active: toPercent(room) > 0 && toPercent(room) <= 55 }"
                    @click="setVal(room.key, room.maxIntensity * 0.45)"
                  >
                    柔光
                  </button>
                  <button
                    type="button"
                    class="preset-pill"
                    :class="{ active: toPercent(room) >= 90 }"
                    @click="setVal(room.key, room.maxIntensity)"
                  >
                    满亮
                  </button>
                </div>

                <button type="button" class="focus-link" @click="focusRoom(room.key)">
                  聚焦视角
                </button>
              </div>
            </div>
          </transition>
        </div>
      </div>
    </div>

    <!-- ==================== 一级视图：家具与智能设备 ==================== -->
    <div v-if="hasDevices" v-show="activePanelTab === 'devices'" class="panel-section">
      <!-- 二级快捷工具栏：运行统计 + 批量控制下拉 -->
      <div class="subbar">
        <span class="subbar-summary">
          运行中 <strong>{{ activeDeviceCount }}</strong> / {{ devices.length }} 项
        </span>

        <div class="dropdown-anchor">
          <button
            type="button"
            class="subbar-trigger"
            :class="{ open: openMenu === 'devBatch' }"
            @click="toggleMenu('devBatch')"
          >
            <span>批量开关</span>
            <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>

          <transition name="menu-pop">
            <div v-if="openMenu === 'devBatch'" class="submenu-popover submenu-popover--right submenu-popover--compact">
              <div class="submenu-title">{{ currentFloorBadge }} 设备批控</div>
              <button type="button" class="submenu-item" @click="runBatchDevices(true)">
                <span class="submenu-item__dot submenu-item__dot--cyan" />
                <span class="submenu-item__label">全部开启</span>
              </button>
              <button type="button" class="submenu-item" @click="runBatchDevices(false)">
                <span class="submenu-item__dot submenu-item__dot--off" />
                <span class="submenu-item__label">全部关闭</span>
              </button>
            </div>
          </transition>
        </div>
      </div>

      <!-- 一级设备分组折叠菜单 -> 二级具体设备开关 -->
      <div class="scroll-body">
        <div
          v-for="group in deviceGroups"
          :key="group.key"
          class="group-block"
          :class="{ 'group-block--open': isGroupExpanded(group.key) }"
        >
          <button
            type="button"
            class="group-header"
            @click="toggleDeviceGroup(group.key)"
          >
            <span class="group-header__left">
              <span class="group-dot" :class="{ active: group.activeCount > 0 }" />
              <span class="group-header__title">{{ group.title }}</span>
            </span>
            <span class="group-header__right">
              <span class="group-header__badge">{{ group.activeCount }}/{{ group.items.length }}</span>
              <svg
                class="chevron chevron--row"
                :class="{ rotated: isGroupExpanded(group.key) }"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
          </button>

          <!-- 二级设备子菜单 -->
          <transition name="expand">
            <div v-if="isGroupExpanded(group.key)" class="group-body">
              <div
                v-for="dev in group.items"
                :key="dev.key"
                class="device-row"
                :class="{ 'device-row--on': dev.isOn }"
                @click="onToggleDevice(dev.key)"
              >
                <div class="device-row__main">
                  <div class="device-row__title">
                    <span class="status-dot" :style="deviceDotStyle(dev)" />
                    <span class="device-row__name">{{ dev.label }}</span>
                  </div>
                  <div class="device-row__meta">
                    <span class="device-row__room">{{ dev.roomLabel }}</span>
                    <span class="device-row__sep">·</span>
                    <span class="device-row__state" :class="{ on: dev.isOn }">
                      {{ deviceStatusText(dev) }}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  class="mini-switch"
                  :class="{ 'mini-switch--on': dev.isOn }"
                  :aria-checked="dev.isOn ? 'true' : 'false'"
                  :style="deviceSwitchStyle(dev)"
                  @click.stop="onToggleDevice(dev.key)"
                >
                  <span class="mini-switch__knob" />
                </button>
              </div>
            </div>
          </transition>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
const FLOOR_SHORT_TITLE = {
  f1: '餐客居家',
  f2: '全景套房',
  f3: '星空露台',
  all: '全栋建筑',
};

const DEVICE_CATEGORY_META = {
  motion: { key: 'motion', title: '电动窗帘与影音', order: 1 },
  atmosphere: { key: 'atmosphere', title: '氛围灯带与水火', order: 2 },
  appliance: { key: 'appliance', title: '智能家电与设备', order: 3 },
};

function classifyDeviceCategory(dev) {
  if (dev.kind === 'curtain' || dev.kind === 'projector' || dev.kind === 'screen') {
    return 'motion';
  }
  if (dev.kind === 'flame' || dev.kind === 'water' || dev.kind === 'lamp') {
    return 'atmosphere';
  }
  if (dev.key && (dev.key.includes('_led') || dev.key.includes('_glow'))) {
    return 'atmosphere';
  }
  return 'appliance';
}

export default {
  name: 'RoomLightPanel',
  props: {
    modelApi: { type: Object, default: null },
    roomStates: { type: Array, default: null },
    deviceStates: { type: Array, default: null },
    activeFloor: { type: String, default: '' },
    floors: { type: Array, default: null },
    explodedView: { type: Boolean, default: false },
  },
  data() {
    return {
      activePanelTab: 'lights',
      openMenu: '',
      expandedRoomKey: '',
      expandedDeviceGroup: '',
      rooms: [],
      devices: [],
      localFloor: '',
      activeTempKey: 'warm3200',
      colorTempPresets: [
        { key: 'warm2700', shortLabel: '暖橘', label: '2700K 暖橘温馨', hex: 0xffb970, css: '#ffb970' },
        { key: 'warm3200', shortLabel: '暖金', label: '3200K 暖金典雅', hex: 0xffd088, css: '#ffd088' },
        { key: 'neutral4000', shortLabel: '自然', label: '4000K 自然柔和', hex: 0xffe8c6, css: '#ffe8c6' },
        { key: 'cool5500', shortLabel: '洁白', label: '5500K 清爽洁白', hex: 0xe6f2ff, css: '#e6f2ff' },
      ],
    };
  },
  computed: {
    hasMultiFloor() {
      return Boolean(this.modelApi && typeof this.modelApi.setActiveFloor === 'function');
    },
    hasDevices() {
      return Boolean(
        (Array.isArray(this.deviceStates) && this.deviceStates.length > 0) ||
          (this.modelApi && typeof this.modelApi.getDeviceList === 'function')
      );
    },
    supportsColorTemp() {
      return Boolean(this.modelApi && typeof this.modelApi.setAllColorTemp === 'function');
    },
    currentFloor() {
      if (this.activeFloor) return this.activeFloor;
      if (this.localFloor) return this.localFloor;
      if (this.modelApi && typeof this.modelApi.getActiveFloor === 'function') {
        return this.modelApi.getActiveFloor();
      }
      return '';
    },
    currentFloorBadge() {
      if (!this.hasMultiFloor) return '全屋';
      if (this.currentFloor === 'all') return '全栋';
      return this.currentFloor ? this.currentFloor.toUpperCase().replace('F', '') + 'F' : '2F';
    },
    currentFloorShortTitle() {
      return FLOOR_SHORT_TITLE[this.currentFloor] || '智控中心';
    },
    floorMenuItems() {
      const src =
        Array.isArray(this.floors) && this.floors.length
          ? [...this.floors].reverse()
          : [
              { key: 'f3', shortLabel: '3F', litRooms: 4, totalRooms: 4, activeDevices: 4, totalDevices: 5 },
              { key: 'f2', shortLabel: '2F', litRooms: 6, totalRooms: 6, activeDevices: 7, totalDevices: 8 },
              { key: 'f1', shortLabel: '1F', litRooms: 7, totalRooms: 8, activeDevices: 5, totalDevices: 6 },
            ];
      const items = src.map((f) => ({
        key: f.key,
        shortLabel: f.shortLabel,
        menuTitle: FLOOR_SHORT_TITLE[f.key] || f.shortLabel,
        meta: `灯光 ${f.litRooms ?? 0}/${f.totalRooms ?? 0} · 设备 ${f.activeDevices ?? 0}/${f.totalDevices ?? 0}`,
      }));
      return [
        {
          key: 'all',
          shortLabel: '全栋',
          menuTitle: '三层建筑总览',
          meta: '联控 1F / 2F / 3F 全部空间',
        },
        ...items,
      ];
    },
    activeTempPreset() {
      return this.colorTempPresets.find((p) => p.key === this.activeTempKey) || this.colorTempPresets[1];
    },
    litRoomCount() {
      return this.rooms.filter((r) => (r.intensity || 0) > 0.02).length;
    },
    activeDeviceCount() {
      return this.devices.filter((d) => Boolean(d.isOn)).length;
    },
    deviceGroups() {
      if (this.currentFloor === 'all') {
        const floorOrder = ['f3', 'f2', 'f1'];
        const floorNames = {
          f3: '3F 星空露台与酒廊',
          f2: '2F 全景套房与影院',
          f1: '1F 餐客厨居家',
        };
        return floorOrder
          .map((fk) => {
            const items = this.devices.filter((d) => d.floorKey === fk);
            return {
              key: `floor_${fk}`,
              title: floorNames[fk],
              items,
              activeCount: items.filter((d) => d.isOn).length,
            };
          })
          .filter((g) => g.items.length > 0);
      }

      const buckets = {};
      this.devices.forEach((dev) => {
        const catKey = classifyDeviceCategory(dev);
        if (!buckets[catKey]) {
          buckets[catKey] = {
            ...DEVICE_CATEGORY_META[catKey],
            items: [],
          };
        }
        buckets[catKey].items.push(dev);
      });

      return Object.values(buckets)
        .sort((a, b) => a.order - b.order)
        .map((g) => ({
          ...g,
          activeCount: g.items.filter((d) => d.isOn).length,
        }));
    },
  },
  watch: {
    modelApi: {
      immediate: true,
      handler(api) {
        if (!api) return;
        if (typeof api.getActiveFloor === 'function') {
          this.localFloor = api.getActiveFloor();
        }
        if (typeof api.getRoomList === 'function') {
          this.rooms = api.getRoomList();
        }
        if (typeof api.getDeviceList === 'function') {
          this.devices = api.getDeviceList();
        }
      },
    },
    activeFloor(val) {
      if (val) {
        this.localFloor = val;
        this.expandedRoomKey = '';
        this.expandedDeviceGroup = '';
        this.openMenu = '';
      }
    },
    roomStates: {
      deep: true,
      immediate: true,
      handler(list) {
        if (Array.isArray(list) && list.length) {
          this.rooms = list.map((r) => ({ ...r }));
        }
      },
    },
    deviceStates: {
      deep: true,
      immediate: true,
      handler(list) {
        if (Array.isArray(list)) {
          this.devices = list.map((d) => ({ ...d }));
        }
      },
    },
    deviceGroups: {
      immediate: true,
      handler(groups) {
        if (groups.length && !groups.some((g) => g.key === this.expandedDeviceGroup)) {
          this.expandedDeviceGroup = groups[0].key;
        }
      },
    },
  },
  mounted() {
    this._onDocClick = () => {
      this.openMenu = '';
    };
    document.addEventListener('click', this._onDocClick);
  },
  beforeDestroy() {
    if (this._onDocClick) {
      document.removeEventListener('click', this._onDocClick);
      this._onDocClick = null;
    }
  },
  methods: {
    toggleMenu(name) {
      this.openMenu = this.openMenu === name ? '' : name;
    },
    switchPrimaryTab(tab) {
      this.activePanelTab = tab;
      this.openMenu = '';
    },
    selectFloor(floorKey) {
      this.localFloor = floorKey;
      this.openMenu = '';
      this.expandedRoomKey = '';
      this.expandedDeviceGroup = '';
      if (this.$listeners && this.$listeners['select-floor']) {
        this.$emit('select-floor', floorKey);
      } else if (this.modelApi && typeof this.modelApi.setActiveFloor === 'function') {
        this.modelApi.setActiveFloor(floorKey);
      }
    },
    toggleExplodedFromMenu() {
      const next = !(this.currentFloor === 'all' && this.explodedView);
      this.openMenu = '';
      if (this.$listeners && this.$listeners['toggle-exploded']) {
        this.$emit('toggle-exploded', next);
      } else if (this.modelApi && typeof this.modelApi.setExplodedView === 'function') {
        this.modelApi.setExplodedView(next);
      }
    },
    toggleRoomExpand(roomKey) {
      this.openMenu = '';
      this.expandedRoomKey = this.expandedRoomKey === roomKey ? '' : roomKey;
    },
    quickToggleRoom(room) {
      if (this.modelApi && typeof this.modelApi.toggleRoomLight === 'function') {
        this.modelApi.toggleRoomLight(room.key);
        return;
      }
      const next = room.intensity > 0.02 ? 0 : room.maxIntensity * 0.75;
      this.updateRoom(room.key, next);
    },
    onChange(key, e) {
      const val = parseFloat(e.target.value);
      this.updateRoom(key, val);
    },
    setVal(key, val) {
      this.updateRoom(key, val);
    },
    runBatchLight(ratio) {
      this.openMenu = '';
      if (this.modelApi && typeof this.modelApi.setFloorLightsAll === 'function' && this.currentFloor) {
        this.modelApi.setFloorLightsAll(this.currentFloor, ratio);
        return;
      }
      this.rooms.forEach((r) => this.updateRoom(r.key, r.maxIntensity * ratio));
    },
    updateRoom(key, val) {
      const room = this.rooms.find((r) => r.key === key);
      if (room) room.intensity = parseFloat(val.toFixed(2));
      if (this.modelApi && this.modelApi.setRoomBrightness) {
        this.modelApi.setRoomBrightness(key, val);
      }
    },
    applyColorTemp(preset) {
      this.activeTempKey = preset.key;
      this.openMenu = '';
      if (this.modelApi && this.modelApi.setAllColorTemp) {
        this.modelApi.setAllColorTemp(preset.hex, this.currentFloor || null);
      }
    },
    toggleDeviceGroup(groupKey) {
      this.openMenu = '';
      this.expandedDeviceGroup = this.expandedDeviceGroup === groupKey ? '' : groupKey;
    },
    isGroupExpanded(groupKey) {
      return this.expandedDeviceGroup === groupKey;
    },
    onToggleDevice(deviceKey) {
      const target = this.devices.find((d) => d.key === deviceKey);
      if (target) target.isOn = !target.isOn;
      if (this.modelApi && typeof this.modelApi.toggleDevice === 'function') {
        this.modelApi.toggleDevice(deviceKey);
      }
    },
    runBatchDevices(flag) {
      this.openMenu = '';
      this.devices.forEach((d) => {
        d.isOn = Boolean(flag);
      });
      if (this.modelApi && typeof this.modelApi.setFloorDevicesAll === 'function') {
        this.modelApi.setFloorDevicesAll(this.currentFloor || 'all', Boolean(flag));
      }
    },
    deviceStatusText(dev) {
      if (dev.kind === 'curtain') return dev.isOn ? '已闭合遮光' : '已拉开采光';
      if (dev.kind === 'projector') return dev.isOn ? '幕布已降下' : '幕布已收起';
      if (dev.kind === 'flame') return dev.isOn ? '焰火氛围开启' : '壁炉已熄灭';
      if (dev.kind === 'water') return dev.isOn ? '水下灯已点亮' : '泡池灯已关闭';
      if (dev.kind === 'fan') return dev.isOn ? '送风运转中' : '已待机停止';
      if (dev.kind === 'screen') return dev.isOn ? '画面显示中' : '息屏待机';
      return dev.isOn ? '运行中' : '已关闭';
    },
    colorCss(hexVal) {
      return `#${(Number(hexVal) || 0xffcb80).toString(16).padStart(6, '0')}`;
    },
    hexToRgbString(hexVal) {
      const hex = Number(hexVal) || 0xffcb80;
      const r = (hex >> 16) & 0xff;
      const g = (hex >> 8) & 0xff;
      const b = hex & 0xff;
      return `${r}, ${g}, ${b}`;
    },
    deviceDotStyle(dev) {
      const rgb = this.hexToRgbString(dev.accentColor);
      return dev.isOn
        ? {
            background: `rgb(${rgb})`,
            boxShadow: `0 0 8px rgba(${rgb}, 0.85)`,
          }
        : {
            background: 'rgba(148, 163, 184, 0.36)',
            boxShadow: 'none',
          };
    },
    deviceSwitchStyle(dev) {
      return {
        '--sw-rgb': this.hexToRgbString(dev.accentColor),
      };
    },
    toPercent(room) {
      return Math.round(((room.intensity || 0) / (room.maxIntensity || 1)) * 100);
    },
    valClass(room) {
      const p = this.toPercent(room);
      if (p === 0) return 'off';
      if (p < 50) return 'dim';
      return 'bright';
    },
    focusRoom(key) {
      if (this.modelApi && this.modelApi.setActiveTab) {
        this.modelApi.setActiveTab(key);
      }
      if (this.modelApi && this.modelApi.focusRoom) {
        this.modelApi.focusRoom(key);
      }
    },
    sliderTrackStyle(room) {
      const rgb = this.hexToRgbString(room.colorHex || 0xffcb80);
      const ratio = (room.intensity || 0) / (room.maxIntensity || 1);
      return {
        '--track-color': `rgba(${rgb}, 0.88)`,
        '--fill-ratio': ratio,
      };
    },
  },
};
</script>

<style lang="scss" scoped>
$ease: cubic-bezier(0.22, 1, 0.36, 1);

.smart-panel {
  width: 308px;
  background: rgba(11, 16, 25, 0.84);
  border: 1px solid rgba(255, 214, 150, 0.22);
  border-radius: 16px;
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
  font-family: 'Inter', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif;
  text-align: left;
  color: rgba(244, 240, 234, 0.92);
  overflow: visible;
}

.smart-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px 10px;
  border-bottom: 1px solid rgba(255, 214, 150, 0.12);
}

.header-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.panel-kicker {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: rgba(255, 206, 134, 0.64);
}

.panel-title-plain {
  font-size: 14px;
  font-weight: 600;
  color: #f8f2e7;
}

.dropdown-anchor {
  position: relative;
}

.floor-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 8px 4px 5px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 214, 150, 0.24);
  color: #fff3de;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;

  &:hover,
  &.open {
    background: rgba(255, 198, 114, 0.16);
    border-color: rgba(255, 214, 150, 0.55);
  }

  &__code {
    font-size: 11px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 5px;
    background: rgba(255, 196, 108, 0.22);
    color: #ffe0a3;
  }

  &__title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.03em;
  }
}

.icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(226, 232, 240, 0.8);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, color 0.2s;

  svg {
    width: 13px;
    height: 13px;
  }

  &:hover {
    background: rgba(255, 200, 118, 0.16);
    border-color: rgba(255, 214, 150, 0.45);
    color: #fff4df;
  }
}

.chevron {
  width: 12px;
  height: 12px;
  opacity: 0.72;
  transition: transform 0.22s $ease;

  &.rotated {
    transform: rotate(180deg);
  }
}

.primary-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 10px 12px 0;
}

.primary-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 8px;
  font-size: 12px;
  font-weight: 600;
  color: rgba(206, 216, 232, 0.72);
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, color 0.2s;

  &:hover {
    color: #fff4df;
    background: rgba(255, 255, 255, 0.07);
  }

  &.active {
    color: #fff2d6;
    background: rgba(255, 194, 106, 0.18);
    border-color: rgba(255, 210, 134, 0.48);
  }
}

.tab-count {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 200, 118, 0.18);
  color: #ffd894;

  &--cyan {
    background: rgba(82, 212, 255, 0.16);
    color: #8ee6ff;
  }
}

.panel-section {
  padding: 10px 12px 12px;
}

.subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.subbar-summary {
  font-size: 11px;
  color: rgba(196, 210, 228, 0.78);

  strong {
    color: #8ce6ff;
    font-weight: 600;
  }
}

.subbar-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  font-size: 11px;
  font-weight: 500;
  color: rgba(232, 236, 244, 0.88);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.11);
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, color 0.2s;

  &:hover,
  &.open {
    background: rgba(255, 198, 114, 0.15);
    border-color: rgba(255, 212, 138, 0.45);
    color: #fff4dc;
  }
}

.swatch-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;

  &--lg {
    width: 10px;
    height: 10px;
  }
}

/* 二级浮层菜单 */
.submenu-popover {
  position: absolute;
  top: calc(100% + 7px);
  z-index: 30;
  min-width: 236px;
  padding: 7px;
  border-radius: 12px;
  background: rgba(10, 15, 24, 0.96);
  border: 1px solid rgba(255, 214, 150, 0.28);
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);

  &--left {
    left: 0;
  }

  &--right {
    right: 0;
  }

  &--compact {
    min-width: 168px;
  }
}

.submenu-title {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: rgba(255, 208, 136, 0.68);
  padding: 3px 8px 6px;
}

.submenu-sep {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin: 5px 4px;
}

.submenu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 236, 244, 0.88);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s, color 0.18s;

  &:hover {
    background: rgba(255, 255, 255, 0.07);
    color: #fff6e5;
  }

  &.active {
    background: rgba(255, 196, 108, 0.16);
    border-color: rgba(255, 210, 134, 0.36);
    color: #ffe2ab;
  }

  &__badge {
    min-width: 32px;
    text-align: center;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 5px;
    border-radius: 5px;
    background: rgba(255, 200, 118, 0.16);
    color: #ffd894;

    &--cyan {
      background: rgba(72, 198, 255, 0.18);
      color: #8ee6ff;
    }
  }

  &__main {
    display: flex;
    flex-direction: column;
    gap: 1px;
    flex: 1;
    min-width: 0;
  }

  &__label {
    font-size: 12px;
    font-weight: 500;
  }

  &__sub {
    font-size: 10px;
    color: rgba(180, 194, 214, 0.68);
  }

  &__check {
    font-size: 12px;
    color: #ffd68c;
    font-weight: 700;
  }

  &__dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;

    &--bright {
      background: #ffe09e;
      box-shadow: 0 0 8px rgba(255, 224, 158, 0.8);
    }

    &--mid {
      background: #ffb866;
    }

    &--cyan {
      background: #5ce0ff;
      box-shadow: 0 0 8px rgba(92, 224, 255, 0.8);
    }

    &--off {
      background: rgba(148, 163, 184, 0.45);
    }
  }
}

.scroll-body {
  max-height: calc(100vh - 285px);
  min-height: 160px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 2px;

  &::-webkit-scrollbar {
    width: 4px;
  }

  &::-webkit-scrollbar-thumb {
    background: rgba(255, 214, 150, 0.24);
    border-radius: 999px;
  }
}

/* 灯光一级卡片 + 二级展开调光菜单 */
.accordion-card {
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.032);
  border: 1px solid rgba(255, 255, 255, 0.08);
  transition: background 0.2s, border-color 0.2s;

  &--lit {
    background: rgba(255, 206, 130, 0.055);
    border-color: rgba(255, 210, 138, 0.18);
  }

  &--open {
    background: rgba(255, 204, 126, 0.09);
    border-color: rgba(255, 212, 142, 0.36);
  }
}

.room-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  cursor: pointer;

  &__left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  &__name {
    font-size: 12px;
    font-weight: 500;
    color: rgba(246, 242, 234, 0.94);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  &__pct {
    font-size: 11px;
    font-weight: 500;
    min-width: 30px;
    text-align: right;

    &.off {
      color: rgba(154, 168, 188, 0.56);
    }

    &.dim {
      color: rgba(255, 210, 138, 0.82);
    }

    &.bright {
      color: #ffefc9;
    }
  }
}

.mini-floor-tag {
  font-size: 9px;
  font-weight: 700;
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(255, 198, 112, 0.18);
  color: #ffd894;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  transition: background 0.2s, box-shadow 0.2s;
}

.room-submenu {
  padding: 2px 10px 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.slider-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 8px;

  &__label {
    font-size: 10px;
    color: rgba(196, 208, 224, 0.72);
    flex-shrink: 0;
  }

  &__val {
    font-size: 10px;
    color: #ffe8bc;
    width: 30px;
    text-align: right;
    flex-shrink: 0;
  }
}

.slider-track {
  flex: 1;
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    height: 100%;
    width: calc(var(--fill-ratio) * 100%);
    background: var(--track-color);
    border-radius: 999px;
  }

  .brightness-slider {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 100%;
    -webkit-appearance: none;
    height: 14px;
    background: transparent;
    outline: none;
    cursor: pointer;
    margin: 0;

    &::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #fff6e5;
      border: 2px solid rgba(255, 210, 140, 0.9);
      box-shadow: 0 0 8px var(--track-color);
    }
  }
}

.room-submenu__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.preset-pills {
  display: inline-flex;
  gap: 4px;
}

.preset-pill {
  padding: 3px 8px;
  font-size: 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(214, 224, 238, 0.8);
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s, color 0.18s;

  &:hover,
  &.active {
    background: rgba(255, 198, 112, 0.2);
    border-color: rgba(255, 212, 138, 0.5);
    color: #fff2d6;
  }
}

.focus-link {
  padding: 3px 8px;
  font-size: 10px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid rgba(102, 200, 255, 0.34);
  background: rgba(68, 174, 245, 0.14);
  color: #a8e4ff;
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s;

  &:hover {
    background: rgba(74, 186, 255, 0.26);
    border-color: rgba(128, 218, 255, 0.6);
  }
}

/* 家具设备一级分组 + 二级设备菜单 */
.group-block {
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  overflow: hidden;

  &--open {
    border-color: rgba(255, 212, 142, 0.24);
  }
}

.group-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 10px;
  background: rgba(255, 255, 255, 0.025);
  border: none;
  color: rgba(242, 238, 232, 0.92);
  cursor: pointer;
  transition: background 0.18s;

  &:hover {
    background: rgba(255, 204, 128, 0.08);
  }

  &__left,
  &__right {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  &__title {
    font-size: 12px;
    font-weight: 600;
  }

  &__badge {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(82, 212, 255, 0.14);
    color: #9be8ff;
  }
}

.group-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(148, 163, 184, 0.36);

  &.active {
    background: #5ce0ff;
    box-shadow: 0 0 8px rgba(92, 224, 255, 0.8);
  }
}

.group-body {
  padding: 4px 7px 7px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.028);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s;

  &:hover {
    background: rgba(255, 255, 255, 0.06);
  }

  &--on {
    background: rgba(255, 208, 134, 0.065);
    border-color: rgba(255, 212, 142, 0.18);
  }

  &__main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  &__title {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  &__name {
    font-size: 12px;
    font-weight: 500;
    color: rgba(246, 242, 234, 0.94);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__meta {
    display: flex;
    align-items: center;
    gap: 5px;
    padding-left: 13px;
    font-size: 10px;
  }

  &__room {
    color: rgba(188, 202, 222, 0.7);
  }

  &__sep {
    opacity: 0.4;
  }

  &__state {
    color: rgba(154, 168, 188, 0.66);

    &.on {
      color: rgba(255, 222, 162, 0.92);
    }
  }
}

.mini-switch {
  position: relative;
  width: 34px;
  height: 19px;
  border-radius: 999px;
  border: 1px solid rgba(180, 194, 214, 0.24);
  background: rgba(46, 56, 72, 0.72);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  transition: background 0.2s, border-color 0.2s, box-shadow 0.2s;

  &__knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: rgba(232, 238, 246, 0.92);
    transition: transform 0.22s $ease, background 0.2s;
  }

  &--on {
    background: rgba(var(--sw-rgb, 255, 203, 128), 0.36);
    border-color: rgba(var(--sw-rgb, 255, 203, 128), 0.84);
    box-shadow: 0 0 10px rgba(var(--sw-rgb, 255, 203, 128), 0.28);

    .mini-switch__knob {
      transform: translateX(15px);
      background: #fff9ec;
    }
  }
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.2s $ease;
}

.menu-pop-enter,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

.expand-enter-active,
.expand-leave-active {
  transition: opacity 0.18s ease, transform 0.2s $ease;
}

.expand-enter,
.expand-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
