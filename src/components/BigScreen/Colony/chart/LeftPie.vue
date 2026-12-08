<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-31 10:55:52
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2023-10-31 14:34:54
-->
<template>
  <div style="width: 100%; height: 100%">
    <div ref="lineCpuChart" :style="{ width: '100%', height: '100%' }" class="chart-style"></div>
  </div>
</template>
<script>
// import resize from "@/components/BigScreen/mixins/resize";
export default {
  mixins: [],
  components: {},
  data() {
    return {
      lineChart: null,
    };
  },
  mounted() {
    this.getLineChart();
  },
  methods: {
    getLineChart() {
      this.setPieChart();
    },
    setPieChart() {
      let lineChart = this.$refs.lineCpuChart;
      if (lineChart) {
        this.lineChart = this.$echarts.init(lineChart);
let title = '总量';
let color =['#c065e7','#765deb','#3862d8','#6a89E2','#219CF9','#6efbbf','#40c057','#ffd351','#ff8e43','#f56b6d'];
let echartData = [{
        name: "A类",
        value: "3720"
    },
    {
        name: "B类",
        value: "2920"
    },
    {
        name: "C类",
        value: "2200"
    },
    {
        name: "D类",
        value: "1420"
    },
    {
        name: "E类",
        value: "3200"
    },
    {
        name: "F类",
        value: "2420"
    },
    {
        name: "G类",
        value: "2200"
    },
    {
        name: "H类",
        value: "1420"
    },
    {
        name: "I类",
        value: "3200"
    },
    {
        name: "J类",
        value: "2420"
    }
];

let formatNumber = function(num) {
    let reg = /(?=(\B)(\d{3})+$)/g;
    return num.toString().replace(reg, ',');
}
let total = echartData.reduce((a, b) => {
    return a + b.value * 1
}, 0);

var option = {
    color: color,
    tooltip: {
        trigger: 'item'
    },
    title: [{
        text: '{name|' + title + '}\n{val|' + formatNumber(total) + '}',
        top: 'center',
        left: 'center',
        textStyle: {
            rich: {
                name: {
                    fontSize: 14,
                    fontWeight: 'normal',
                    color: '#fff',
                    padding: [10, 0]
                },
                val: {
                    fontSize: 10,
                    fontWeight: 'bolder',
                    color: '#fff',
                }
            }
        }
    },{
        text: '单位：个',
        top: 20,
        left: 20,
        textStyle: {
            fontSize: 14,
            color:'#666666',
            fontWeight: 400
        },
        show: false
    }],
    series: [{
        type: 'pie',
        roseType: 'radius',
        radius: ['25%', '60%'],
        center: ['50%', '50%'],
        data: echartData,
        hoverAnimation: false,

        label: {
                show: false,
                // position: 'center'
            },
            labelLine: {
                show: false
            },
    }]
};
        this.lineChart.setOption(option);
      }
    },
  },
};
</script>
