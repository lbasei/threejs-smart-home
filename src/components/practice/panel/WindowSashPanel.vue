<template>
  <div class="window-sash-panel" :class="{ 'window-sash-panel--embedded': embedded }">
    <div v-if="!embedded" class="panel-header">
      <span class="panel-title">窗户开合</span>
      <button type="button" class="collapse-btn" @click="collapsed = !collapsed">
        {{ collapsed ? '展开' : '收起' }}
      </button>
    </div>
    <transition name="slide">
      <div v-show="embedded || !collapsed" class="panel-body" :class="{ 'panel-body--embedded': embedded }">
        <div v-if="!items.length" class="empty-hint">暂无窗户（DWG 洞口或手动放置）</div>
        <div v-for="item in items" :key="item.placementIndex" class="sash-row">
          <div class="sash-label" :title="item.hint">{{ item.label }}</div>
          <div class="slider-wrap">
            <div class="slider-track" :style="trackStyle(item.open01)">
              <input
                type="range"
                class="sash-slider"
                min="0"
                max="1"
                step="0.05"
                :value="item.open01"
                @input="onSlider(item.placementIndex, $event)"
              />
            </div>
            <span class="slider-val">{{ percent(item.open01) }}%</span>
          </div>
          <div class="btn-group">
            <button type="button" class="sash-btn" @click="emitOpen(item.placementIndex, 0)">关</button>
            <button type="button" class="sash-btn" @click="emitOpen(item.placementIndex, 0.5)">半</button>
            <button type="button" class="sash-btn" @click="emitOpen(item.placementIndex, 1)">开</button>
          </div>
        </div>
        <div v-if="items.length && !hideBulkActions" class="all-row">
          <span class="all-label">全部</span>
          <div class="btn-group">
            <button type="button" class="sash-btn" @click="emitAll(0)">全关</button>
            <button type="button" class="sash-btn" @click="emitAll(1)">全开</button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script>
function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export default {
  name: 'WindowSashPanel',
  props: {
    items: {
      type: Array,
      default: () => []
    },
    /** 嵌入浮窗：无标题栏与折叠，始终展开 */
    embedded: {
      type: Boolean,
      default: false
    },
    /** 单窗场景隐藏全关/全开 */
    hideBulkActions: {
      type: Boolean,
      default: false
    }
  },
  data() {
    return {
      collapsed: false
    };
  },
  methods: {
    onSlider(placementIndex, e) {
      const open01 = parseFloat(e.target.value);
      this.$emit('open-change', { placementIndex, open01: clamp01(open01) });
    },
    emitOpen(placementIndex, open01) {
      this.$emit('open-change', { placementIndex, open01: clamp01(open01) });
    },
    emitAll(open01) {
      const t = clamp01(open01);
      this.items.forEach((item) => {
        this.$emit('open-change', { placementIndex: item.placementIndex, open01: t });
      });
    },
    percent(open01) {
      return Math.round(clamp01(open01) * 100);
    },
    trackStyle(open01) {
      const t = clamp01(open01);
      return {
        '--fill': String(t),
        '--track-color': 'rgba(120, 200, 255, 0.75)'
      };
    }
  }
};
</script>

<style lang="scss" scoped>
$ease-smooth: cubic-bezier(0.22, 1, 0.36, 1);
$ease-out-soft: cubic-bezier(0.16, 1, 0.3, 1);
$dur-ui: 0.32s;
$glass: blur(10px);

.window-sash-panel--embedded {
  width: 100%;
  background: transparent;
  border: none;
  box-shadow: none;
}

.window-sash-panel {
  width: 268px;
  background: rgba(12, 26, 48, 0.5);
  border: 1px solid rgba(100, 210, 170, 0.28);
  border-radius: 12px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  backdrop-filter: $glass saturate(1.1);
  -webkit-backdrop-filter: $glass saturate(1.1);
  overflow: hidden;
  text-align: left;
  font-family: 'Inter', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif;
  letter-spacing: 0.02em;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(100, 210, 170, 0.18);
  background: rgba(40, 120, 90, 0.15);
  backdrop-filter: $glass saturate(1.05);
  -webkit-backdrop-filter: $glass saturate(1.05);
}

.panel-title {
  font-size: 13px;
  font-weight: 500;
  color: rgba(248, 252, 255, 0.94);
  letter-spacing: 0.06em;
}

.collapse-btn {
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.06em;
  color: rgba(150, 230, 200, 0.85);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(120, 220, 180, 0.22);
  border-radius: 8px;
  cursor: pointer;
  padding: 4px 10px;
  transition:
    color $dur-ui $ease-out-soft,
    background $dur-ui $ease-out-soft,
    border-color $dur-ui $ease-out-soft,
    transform $dur-ui $ease-smooth;
}

.collapse-btn:hover {
  color: rgba(220, 255, 240, 0.98);
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(160, 240, 210, 0.38);
  transform: translateY(-1px);
}

.panel-body {
  padding: 10px 14px 12px;
}

.panel-body--embedded {
  padding: 0;
}

.empty-hint {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
  padding: 8px 0;
}

.sash-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.sash-row:last-of-type {
  border-bottom: none;
}

.sash-label {
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: rgba(215, 228, 240, 0.82);
}

.slider-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.slider-track {
  flex: 1;
  position: relative;
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    height: 100%;
    width: calc(var(--fill) * 100%);
    background: var(--track-color);
    border-radius: 3px;
    pointer-events: none;
    transition: width $dur-ui $ease-smooth;
  }
}

.sash-slider {
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 100%;
  -webkit-appearance: none;
  height: 6px;
  background: transparent;
  outline: none;
  cursor: pointer;
  margin: 0;

  &::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--track-color);
    cursor: pointer;
    box-shadow: 0 0 6px rgba(120, 200, 255, 0.5);
    border: 2px solid rgba(255, 255, 255, 0.5);
    transition: transform $dur-ui $ease-smooth, box-shadow $dur-ui $ease-smooth;
  }

  &::-webkit-slider-thumb:hover {
    transform: scale(1.08);
  }
}

.slider-val {
  font-size: 10px;
  width: 32px;
  text-align: right;
  color: rgba(180, 230, 255, 0.9);
  flex-shrink: 0;
  font-weight: 600;
}

.btn-group {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.sash-btn {
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.05em;
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid rgba(100, 210, 170, 0.38);
  background: rgba(60, 140, 110, 0.22);
  color: rgba(235, 255, 248, 0.94);
  cursor: pointer;
  backdrop-filter: $glass saturate(1.05);
  -webkit-backdrop-filter: $glass saturate(1.05);
  transition:
    background $dur-ui $ease-out-soft,
    border-color $dur-ui $ease-out-soft,
    transform $dur-ui $ease-smooth,
    box-shadow $dur-ui $ease-smooth;
}

.sash-btn:hover {
  background: rgba(80, 180, 145, 0.34);
  border-color: rgba(140, 230, 200, 0.48);
  transform: translateY(-1px);
  box-shadow: 0 4px 14px rgba(40, 120, 90, 0.25);
}

.all-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 6px;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.all-label {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.7);
}

.slide-enter-active,
.slide-leave-active {
  transition: opacity 0.28s $ease-out-soft;
}

.slide-enter,
.slide-leave-to {
  opacity: 0;
}
</style>
