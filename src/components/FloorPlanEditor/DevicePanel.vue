<template>
  <aside v-if="visible" class="device-panel">
    <div class="device-panel__header">
      <span class="device-panel__title">{{ title }}</span>
    </div>
    <div class="device-panel__grid">
      <div
        v-for="item in items"
        :key="item.id"
        class="device-card"
        :class="{ 'device-card--active': selectedId === item.id }"
        @click="$emit('select', item)"
      >
        <span class="device-card__icon">{{ item.icon || '&#x25A3;' }}</span>
        <span class="device-card__name">{{ item.name }}</span>
      </div>
    </div>
  </aside>
</template>

<script>
export default {
  name: 'DevicePanel',
  props: {
    visible: { type: Boolean, default: false },
    title: { type: String, default: '设备' },
    items: { type: Array, default: () => [] },
    selectedId: { type: String, default: '' }
  }
};
</script>

<style scoped lang="scss">
.device-panel {
  display: flex;
  flex-direction: column;
  padding: 16px 12px;
  min-width: 120px;
  max-width: 140px;
  gap: 12px;

  &__header {
    padding: 6px 8px;
  }

  &__title {
    font-family: 'Inter', 'PingFang SC', system-ui, sans-serif;
    font-size: 14px;
    font-weight: 600;
    color: #f0c040;
    letter-spacing: 0.5px;
    border-left: 3px solid #f0c040;
    padding-left: 8px;
  }

  &__grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
}

.device-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 10px 6px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
  user-select: none;

  &:hover {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(240, 192, 64, 0.3);
  }

  &--active {
    background: rgba(240, 192, 64, 0.12);
    border-color: rgba(240, 192, 64, 0.5);
  }

  &__icon {
    font-size: 20px;
    color: rgba(230, 237, 243, 0.7);
  }

  &__name {
    font-size: 11px;
    color: rgba(230, 237, 243, 0.75);
    text-align: center;
    line-height: 1.2;
    font-family: 'Inter', 'PingFang SC', system-ui, sans-serif;
  }
}
</style>
