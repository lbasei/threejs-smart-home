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
    <div
      ref="lineCpuChart"
      :style="{ width: '100%', height: '100%' }"
      class="chart-style"
    ></div>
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
        var option = {
          tooltip: {
            trigger: "axis",
            axisPointer: {
              lineStyle: {
                color: "#fff",
              },
            },
          },
          grid: {
            top: "5%",
            height: '70%'
          },
          xAxis: [
            {
              type: "category",
              boundaryGap: false,
              axisLine: {
                lineStyle: {
                  color: "#2f93ff",
                },
              },
              axisLabel: {
                textStyle: {
                  color: "#fff",
                  fontSize: "12",
                },
              },
              data: [
                "1",
                "2",
                "3",
                "4",
                "5",
                "6",
                "7",
                "8",
                "9",
                "10",
                "11",
                "12",
                "13",
                "14",
                "15",
                "16",
                "17",
                "18",
                "19",
                "20",
                "21",
                "22",
                "23",
                "24",
                "25",
                "26",
                "27",
                "28",
                "29",
                "30",
                "31",
              ],
            },
          ],
          yAxis: [
            {
              min: 0,
              max: 100,
              interval: 20,
              type: "value",
              axisTick: {
                show: false,
              },
              axisLine: {
                lineStyle: {
                  color: "#2f93ff",
                },
              },

              axisLabel: {
                margin: 10,
                textStyle: {
                  color: "#2f93ff",
                  fontSize: "12",
                },
              },
              splitLine: {
                lineStyle: {
                            type: 'dashed',
                            color: '#0061ca'
                        }
              },
            },
          ],
          // visualMap: [{
          //     show: false,
          //     pieces: [
          //         {
          //             gt: 0,
          //             lt: 30,
          //             color: '#FFFF00',
          //         },
          //         {
          //             gt: 30,
          //             lt: 54,
          //             color: '#00A1EA',
          //         }
          //     ],
          //     outOfRange: {
          //         color: '#FF5D1D',
          //     },
          // }, ],
          series: [
            {
              name: "cpu使用率",
              type: "line",
              smooth: true,
              markLine: {
                //最大值和最小值
                data: [
                  {
                    name: "阈值80",
                    yAxis: 80,
                    label: {
                      show: "false",
                      position: "end",
                      formatter: "阈值80",
                    },
                    lineStyle: {
                      normal: {
                        width: 2,
                        color: "#FF5D1D",
                      },
                    },
                  },
                ],
              },
              lineStyle: {
                normal: {
                  width: 1,
                },
              },
              symbol: "circle",
              symbolSize: 4,
              itemStyle: {
                normal: {
                  color: "green",
                  // borderColor: 'blue', //拐点边框颜色
                },
              },
              data: [
                10, 50, 60, 62, 52, 70, 79, 80, 96, 95, 94, 92, 86, 82, 40, 46,
                47, 49, 52, 52, 52, 52, 55, 52, 52, 49, 52, 52, 52, 52, 52,
              ],
            },
          ],
        };
        this.lineChart.setOption(option);
      }
    },
  },
};
</script>
