<template>
  <div class="chart-panel bar-panel">
    <div class="panel-title">房间电量月份统计</div>
    <div ref="chartDom" class="chart-inner"></div>
  </div>
</template>

<script>
const ROOM_COLORS = [
  '#2f93ff', '#01cbb3', '#e2c509', '#ff6b6b',
  '#9b59b6', '#ff9f43', '#48dbfb',
];

export default {
  name: 'BarChartPanel',
  props: {
    powerData: { type: Array, default: () => [] },
  },
  data() {
    return { chart: null };
  },
  watch: {
    powerData: {
      deep: true,
      handler() { this.renderChart(); },
    },
  },
  mounted() {
    this.renderChart();
    window.addEventListener('resize', this.handleResize);
  },
  beforeDestroy() {
    window.removeEventListener('resize', this.handleResize);
    if (this.chart) this.chart.dispose();
  },
  methods: {
    renderChart() {
      const dom = this.$refs.chartDom;
      if (!dom || !this.powerData.length) return;
      if (!this.chart) this.chart = this.$echarts.init(dom);

      const months = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
      const series = this.powerData.map((room, i) => ({
        name: room.label,
        type: 'bar',
        stack: 'total',
        barWidth: '55%',
        itemStyle: { color: ROOM_COLORS[i % ROOM_COLORS.length] },
        emphasis: { focus: 'series' },
        data: room.monthly,
      }));

      const option = {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: 'rgba(15, 32, 60, 0.95)',
          borderColor: 'rgba(47,147,255,0.4)',
          textStyle: { color: '#e0e0e0', fontSize: 12 },
          formatter: (params) => {
            const month = params[0].axisValue;
            let html = `<div style="font-weight:600;margin-bottom:5px;color:#7ec8ff">${month}</div>`;
            let total = 0;
            params.forEach((p) => {
              total += p.value;
              html += `<div style="display:flex;justify-content:space-between;gap:16px">
                <span>${p.marker}${p.seriesName}</span>
                <span style="font-weight:600">${p.value} kWh</span>
              </div>`;
            });
            html += `<div style="border-top:1px solid rgba(255,255,255,0.15);margin-top:5px;padding-top:4px;font-weight:600;color:#fff">
              合计：${total} kWh</div>`;
            return html;
          },
        },
        legend: {
          top: 4,
          textStyle: { color: 'rgba(255,255,255,0.75)', fontSize: 10 },
          itemWidth: 8,
          itemHeight: 8,
          itemGap: 6,
        },
        grid: { left: 4, right: 8, top: 48, bottom: 4, containLabel: true },
        xAxis: {
          type: 'category',
          data: months,
          axisLine: { lineStyle: { color: 'rgba(47,147,255,0.5)' } },
          axisLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 10 },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value',
          name: 'kWh',
          nameTextStyle: { color: 'rgba(255,255,255,0.5)', fontSize: 10 },
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 10 },
          splitLine: { lineStyle: { color: 'rgba(47,147,255,0.12)', type: 'dashed' } },
        },
        series,
      };

      this.chart.setOption(option, true);

      // 鼠标悬停时向父组件发送当前月份索引
      this.chart.off('mousemove');
      this.chart.on('mousemove', (params) => {
        if (params.dataIndex != null) {
          this.$emit('hover-month', params.dataIndex);
        }
      });
    },
    handleResize() {
      this.chart && this.chart.resize();
    },
  },
};
</script>

<style lang="scss" scoped>
.bar-panel {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  .panel-title {
    font-size: 13px;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.95);
    padding: 10px 12px 6px;
    border-bottom: 1px solid rgba(47, 147, 255, 0.3);
    letter-spacing: 0.4px;
  }
  .chart-inner {
    flex: 1;
    min-height: 0;
  }
}
</style>
