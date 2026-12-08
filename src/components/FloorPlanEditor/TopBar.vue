<template>
  <header class="top-bar">
    <div class="top-bar__left">
      <span class="top-bar__avatar">&#x2699;</span>
      <span class="top-bar__time">{{ time }}</span>
    </div>
    <div class="top-bar__right">
      <button class="top-bar__settings" title="设置" @click="$emit('settings')">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"
          />
        </svg>
      </button>
    </div>
  </header>
</template>

<script>
export default {
  name: 'TopBar',
  props: {
    time: { type: String, default: '19:20' }
  }
};
</script>

<style scoped lang="scss">
.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 24px;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  pointer-events: none;

  &__left, &__right {
    display: flex;
    align-items: center;
    gap: 12px;
    pointer-events: auto;
  }

  &__avatar {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    color: rgba(255, 255, 255, 0.6);
  }

  &__time {
    font-family: 'Barlow', 'Inter', system-ui, sans-serif;
    font-size: 15px;
    font-weight: 500;
    color: rgba(230, 237, 243, 0.85);
    letter-spacing: 0.5px;
  }

  &__settings {
    background: none;
    border: none;
    cursor: pointer;
    color: rgba(230, 237, 243, 0.6);
    padding: 6px;
    border-radius: 8px;
    transition: color 0.2s, background 0.2s;

    &:hover {
      color: rgba(230, 237, 243, 0.9);
      background: rgba(255, 255, 255, 0.06);
    }
  }
}
</style>
