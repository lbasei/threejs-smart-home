<template>
  <div class="chart-panel ring-panel">
    <div class="panel-title">
      {{ monthLabel }} 各房间用电占比
    </div>
    <div ref="chartDom" class="chart-inner"></div>
  </div>
</template>

<script>
const ROOM_COLORS = [
  '#2f93ff', '#01cbb3', '#e2c509', '#ff6b6b',
  '#9b59b6', '#ff9f43', '#48dbfb',
];

export default {
  name: 'RingChartPanel',
  props: {
    monthData:  { type: Array,  default: () => [] },
    monthLabel: { type: String, default: '' },
  },
  data() {
    return { chart: null };
  },
  watch: {
    monthData: {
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
      if (!dom) return;
      if (!this.chart) this.chart = this.$echarts.init(dom);

      const data = this.monthData.map((d, i) => ({
        name: d.label,
        value: d.value,
        itemStyle: {
          color: ROOM_COLORS[i % ROOM_COLORS.length],
          borderColor: 'rgba(15, 32, 60, 0.9)',
          borderWidth: 2,
        },
      }));

      const total = data.reduce((s, d) => s + d.value, 0);

      const option = {
        tooltip: {
          trigger: 'item',
          backgroundColor: 'rgba(15, 32, 60, 0.95)',
          borderColor: 'rgba(47,147,255,0.4)',
          textStyle: { color: '#e0e0e0', fontSize: 12 },
          formatter: (p) =>
            `${p.marker}<span style="font-weight:600">${p.name}</span><br/>
             ${p.value} kWh &nbsp;<span style="color:#7ec8ff">${p.percent}%</span>`,
        },
        legend: {
          orient: 'vertical',
          right: '4%',
          top: 'middle',
          textStyle: { color: 'rgba(255,255,255,0.8)', fontSize: 11 },
          itemWidth: 8,
          itemHeight: 8,
          itemGap: 10,
          formatter: (name) => {
            const item = data.find((d) => d.name === name);
            const pct = total ? ((item.value / total) * 100).toFixed(1) : 0;
            return `${name}  ${pct}%`;
          },
        },
        graphic: [
          {
            type: 'text',
            left: '26%',
            top: 'middle',
            style: {
              text: `${total}\nkWh`,
              textAlign: 'center',
              fill: 'rgba(255,255,255,0.85)',
              fontSize: 13,
              fontWeight: 'bold',
              lineHeight: 20,
            },
            z: 100,
          },
        ],
        series: [
          {
            type: 'pie',
            radius: ['44%', '66%'],
            center: ['28%', '52%'],
            avoidLabelOverlap: false,
            label: { show: false },
            labelLine: { show: false },
            emphasis: {
              scale: true,
              scaleSize: 6,
              label: {
                show: true,
                fontSize: 11,
                color: '#fff',
                formatter: '{d}%',
              },
            },
            data,
          },
        ],
      };

      this.chart.setOption(option, true);
    },
    handleResize() {
      this.chart && this.chart.resize();
    },
  },
};
</script>

<style lang="scss" scoped>
.ring-panel {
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
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chart-inner {
    flex: 1;
    min-height: 0;
  }
}
</style>
