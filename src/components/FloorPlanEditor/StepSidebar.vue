<template>
  <aside class="step-sidebar">
    <div class="step-list">
      <div
        v-for="(step, idx) in steps"
        :key="step.key"
        class="step-item"
        :class="{
          'step-item--completed': step.status === 'completed',
          'step-item--active': step.status === 'active',
          'step-item--pending': step.status === 'pending'
        }"
        @click="onStepClick(idx)"
      >
        <span class="step-icon">
          <svg v-if="step.status === 'completed'" viewBox="0 0 24 24" width="18" height="18">
            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" />
            <path d="M8 12l3 3 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <svg v-else-if="step.status === 'active'" viewBox="0 0 24 24" width="18" height="18">
            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" />
            <circle cx="12" cy="12" r="4" fill="currentColor" />
          </svg>
          <svg v-else viewBox="0 0 24 24" width="18" height="18">
            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" opacity="0.4" />
          </svg>
        </span>
        <span class="step-label">{{ step.label }}</span>
      </div>
    </div>
    <button
      class="step-next-btn"
      :disabled="!canNext"
      @click="$emit('next')"
    >
      {{ nextLabel }}
    </button>
  </aside>
</template>

<script>
export default {
  name: 'StepSidebar',
  props: {
    steps: { type: Array, required: true },
    currentStep: { type: Number, default: 0 },
    canNext: { type: Boolean, default: true }
  },
  computed: {
    nextLabel() {
      const cur = this.steps[this.currentStep];
      if (!cur) return '下一步';
      if (cur.key === '3d') return '生成模型';
      return '下一步';
    }
  },
  methods: {
    onStepClick(idx) {
      if (idx <= this.currentStep) {
        this.$emit('goto', idx);
      }
    }
  }
};
</script>

<style scoped lang="scss">
.step-sidebar {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 24px 20px;
  gap: 16px;
  min-width: 160px;
}

.step-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.step-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  cursor: default;
  transition: background 0.2s;
  user-select: none;

  &--completed {
    color: #f0c040;
    cursor: pointer;

    .step-icon { color: #f0c040; }
    .step-label { color: #f0c040; }

    &:hover { background: rgba(240, 192, 64, 0.06); }
  }

  &--active {
    color: #fff;
    background: rgba(240, 192, 64, 0.08);

    .step-icon { color: #f0c040; }
    .step-label {
      color: #f0c040;
      font-weight: 600;
    }
  }

  &--pending {
    color: rgba(139, 148, 158, 0.6);

    .step-icon { color: rgba(139, 148, 158, 0.4); }
    .step-label { color: rgba(139, 148, 158, 0.6); }
  }
}

.step-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.step-label {
  font-family: 'Inter', 'PingFang SC', system-ui, sans-serif;
  font-size: 14px;
  letter-spacing: 0.3px;
}

.step-next-btn {
  margin-top: 12px;
  padding: 10px 24px;
  background: #f0c040;
  color: #1a1a2e;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s, opacity 0.2s;
  font-family: 'Inter', 'PingFang SC', system-ui, sans-serif;

  &:hover:not(:disabled) {
    background: #f5d060;
  }

  &:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
}
</style>
