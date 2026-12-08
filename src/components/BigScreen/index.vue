<!--
 * @Description: 
 * @Version: 2.10.8
 * @Author: 
 * @Date: 2023-10-20 15:44:56
 * @LastEditors: Please set LastEditors
 * @LastEditTime: 2024-03-18 09:10:31
-->
<template>
  <div class="zhjf-container">
    <!-- <div v-if="loading" class="loading">
      <div></div>
    </div> -->
    <div class="hly-head">
      <div class="hly-head-left">
        <div
          @click="changeMenu(1)"
          :class="menuActive == 1 ? 'menu menu-active' : 'menu'"
        >
          <div>3D 集 群</div>
        </div>
        <div
          @click="changeMenu(2)"
          :class="menuActive == 2 ? 'menu menu-active' : 'menu'"
        >
          <div>数 字 机 房</div>
        </div>
        <div
          @click="changeMenu(3)"
          :class="menuActive == 3 ? 'menu menu-active' : 'menu'"
        >
          <div>三 维 地 图</div>
        </div>
      </div>
      <div class="hly-head-center">
        <div>X X IOC 智 慧 城 市 运 行 中 心</div>
      </div>
      <div class="hly-head-right">
        <div class="menu">
          <div>效 能 分 析</div>
        </div>
        <div class="menu">
          <div>一 体 机</div>
        </div>
        <div class="time">
          <div class="topTime">{{ topTime }}</div>
          <div class="bottomTime">{{ bottomTime }}</div>
        </div>
      </div>
    </div>
    <div class="hly-body">
      <div class="content-main">
        <SingleModel @handleLoadMask="handleLoadMask"></SingleModel>
      </div>
      <div class="content-chart-left">
        <div class="content-chart-left-item">
          <div class="content-chart-left-item-head">
            <div>集 群 资 源 监 控</div>
          </div>
          <div class="content-chart-left-item-body">
            <div class="content-chart-left-item-body-chart">
              <LeftCpu></LeftCpu>
            </div>
            <div class="content-chart-left-item-body-chart">
              <LeftPie style="position: absolute;width: 200px;height: 200px;top:135px;right:30px"></LeftPie>
              <LeftPie style="position: absolute;width: 200px;height: 200px;top:135px;left:40px"></LeftPie>
            </div>
          </div>
        </div>
        <div class="content-chart-left-item">
          <div class="content-chart-left-item-head">
            <div>集 群 数 据 统 计</div>
          </div>
          <div style="position: relative;" class="content-chart-left-item-body">
            <div class="content-chart-left-item-body-info2"></div>
            <div class="content-chart-left-item-body-info3">
              <div class="content-chart-left-item-body-info3-icon"></div>
            </div>
            <div class="content-chart-left-item-body-info4">
              <div class="content-chart-left-item-body-info4-icon"></div>
            </div>
            <div class="content-chart-left-item-body-info5">
              <div class="content-chart-left-item-body-info5-icon"></div>
            </div>
            <div class="content-chart-left-item-body-info6">
              <div class="content-chart-left-item-body-info6-icon"></div>
            </div>
            <div style="left:90px;top:40px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:90px;top:75px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:90px;top:150px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:90px;top:185px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>

            
            <div style="left:285px;top:40px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:285px;top:75px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:285px;top:150px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
            <div style="left:285px;top:185px;" class="textTest">
              <div>年用总电量 600KJ</div>
            </div>
          </div>
        </div>
        <div class="content-chart-left-item">
          <div class="content-chart-left-item-head">
            <div>集 群 日 志 记 录</div>
          </div>
          <div class="content-chart-left-item-body">
            <dv-scroll-board :config="config" ref="scrollBoard" />
          </div>
        </div>
      </div>
      <div class="content-chart-center">
        <div class="item-one">
          <div class="img"></div>
          <div class="text">
            <div class="top">2560<span> 个</span></div>
            <div class="bottom">
              监测设备数量 
              <span style="color:#234660;font-size: 8px;font-weight: unset;">较昨日 </span>
              <span style="color: #43a386;font-size: 8px;font-weight: unset;">+2</span>
            </div>
          </div>
        </div>
        <div class="item-one">
          <div class="img"></div>
          <div class="text">
            <div class="top" style="color: #ff9f6b">12<span> 个</span></div>
            <div class="bottom">
              累计预警 
              <span style="color:#234660;font-size: 8px;font-weight: unset;">较昨日 </span>
              <span style="color: #b07459;font-size: 8px;font-weight: unset;">+2</span>
            </div>
          </div>
        </div>
        <div class="item-one">
          <div class="img"></div>
          <div class="text">
            <div class="top" style="color: #f2576d">22<span> 个</span></div>
            <div class="bottom">
              载荷阈值报警 
              <span style="color:#234660;font-size: 8px;font-weight: unset;">较昨日 </span>
              <span style="color: #913f56;font-size: 8px;font-weight: unset;">+3</span>
            </div>
          </div>
        </div>
        <div class="item-one">
          <div class="img"></div>
          <div class="text">
            <div class="top" style="color: #4491f2">6<span> 个</span></div>
            <div class="bottom">
              离线及其他情况
              <span style="font-size: 8px;font-weight: unset;">较昨日 </span>
              <span style="color: #4491f2;font-size: 8px;font-weight: unset;">+4</span>
            </div>
          </div>
        </div>
      </div>
      <div class="content-chart-right">
        <div class="content-chart-right-item">
          <div class="content-chart-left-item-head">
            <div>集 群 总 览</div>
          </div>
          <div class="content-chart-right-item-body">
            <div class="content-chart-right-item-body-info"></div>
            <div class="content-chart-right-item-body-text">随着计算机技术的不断发展，为了满足大规模数据处理的需求，集群技术逐渐成为了解决这类问题的主流方案。集群是在局域网或互联网中连接多台计算机，通过软件和硬件来实现资源共享和任务分配，共同完成一个任务的高性能计算系统。集群主要用于大规模数据处理、科学计算、数字媒体处理等领域，可以提供更高的计算效率和更大的数据存储容量。</div>
          </div>
        </div>
        <div class="content-chart-right-item">
          <div class="content-chart-left-item-head">
            <div>当 前 机 器 数 据 信 息</div>
          </div>
          <div class="content-chart-right-item-body">
            <div class="content-chart-right-item-body-info2"></div>
            <RightLine style="position: absolute;width: 100%;height: 100px;"></RightLine>
            <RightPie style="position: absolute;width: 150px;height: 120px;top:150px;right:60px"></RightPie>
            <div style="position: absolute;width: 150px;height: 120px;top:140px;right:55px;font-family: PangMenZhengDao;font-size: 12px;">集群统计态势</div>
            <div style="position: absolute;width: 150px;height: 120px;top:140px;left:35px;font-family: PangMenZhengDao;font-size: 12px;">集群资源占比</div>
            <div style="position: absolute;width: 150px;height: 120px;top:170px;left:35px;font-family: PangMenZhengDao;font-size: 18px;">75.84%</div>
          </div>
        </div>
        <div class="content-chart-right-item">
          <div class="content-chart-left-item-head">
            <div>虚 拟 机 内 存 占 用 TOP5</div>
          </div>
          <div class="content-chart-right-item-body">
            <div class="content-chart-right-item-body-info3">
              <div style="display: flex;top: 5px;position: absolute;left: 40px;">
                <div style="color: #a53939">1 </div>
                <div style="margin-left: 20px;">计算集群内存占用 60%</div>
                <div style="width: 40px;height: 20px;background: #cc923f;border-radius: 5px;color: #fff;margin-left: 80px;">热</div>
              </div>
              <div style="display: flex;top: 45px;position: absolute;left: 40px;">
                <div style="color: #c1721d">2 </div>
                <div style="margin-left: 20px;">管理集群内存占用 57%</div>
                <div style="width: 40px;height: 20px;background: #cc923f;border-radius: 5px;color: #fff;margin-left: 75px;">热</div>
              </div>
              <div style="display: flex;top: 85px;position: absolute;left: 40px;">
                <div style="color: #54882a">3 </div>
                <div style="margin-left: 20px;">管理集群2内存占用 48%</div>
                <div style="width: 40px;height: 20px;background: #a53939;border-radius: 5px;color: #fff;margin-left: 63px;">新</div>
              </div>
              <div style="display: flex;top: 125px;position: absolute;left: 40px;">
                <div style="color: #3192dc">4 </div>
                <div style="margin-left: 20px;">存储集群内存占用 46%</div>
              </div>
              <div style="display: flex;top: 165px;position: absolute;left: 40px;">
                <div style="color: #3786a7">5 </div>
                <div style="margin-left: 20px;">计算集群2内存占用 30%</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import SingleModel from "@/components/singleModel";
//import LoadMask from '@/components/Load/index.vue';
import LeftCpu from "@/components/BigScreen/Colony/chart/LeftCpu.vue";
import RightLine from "@/components/BigScreen/Colony/chart/RightLine.vue";
import RightPie from "@/components/BigScreen/Colony/chart/RightPie.vue";
import LeftPie from "@/components/BigScreen/Colony/chart/LeftPie.vue";
export default {
  name: "ZHJF-TS",
  data() {
    return {
      menuActive: 1,
      topTime: "",
      bottomTime: "",
      loading: true,
      config: {
        columnWidth: [50,150,150],
  header: ['序号', '时间', '告警'],
  data: [
    ['1', '2023-09-02', '路由器连接失败'],
    ['2', '2023-09-02', 'PAD终端异常'],
    ['3', '2023-09-01', '会议设备访问异常'],
    ['4', '2023-08-02', '路由负载异常'],
    ['5', '2023-07-28', '防火墙关闭'],
    ['6', '2023-07-25', '防火墙打开'],
    ['7', '2023-07-23', '磁盘空间不足'],
    ['8', '2023-07-22', '磁盘空间不足'],
    ['9', '2023-07-20', '路由器连接失败'],
    ['10', '2023-07-15', '新增路由器']
  ]
}
    };
  },
  components: {  SingleModel, LeftCpu, RightLine, RightPie, LeftPie },
  methods: {
    changeMenu(index) {
      this.menuActive = index;
    },
    handleLoadMask(modelFinish) {
      if (modelFinish) {
        // eslint-disable-next-line no-debugger
        this.loading = false;
      }
    },
  },
  mounted() {
    setInterval(() => {
      this.topTime = this.$dayjs().format("YYYY/MM/DD");
      this.bottomTime = this.$dayjs().format("HH:mm:ss");
    }, 1000);
  },
};
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style lang="scss" scoped>
::v-deep .dv-scroll-board .header {
  background: #05192b !important;
  border: 1px solid #1a285b;
  border-top-left-radius: 5px;
  border-top-right-radius: 5px;
  
  font-family: PangMenZhengDao;
}
::v-deep .row-item{
  background: #051527 !important;
  
  font-family: PangMenZhengDao;
}
.loading {
    width: 100%;
    height: 100vh;
    background: #2f417c;
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 100;
    div {
      width: 500px;
      height: 500px;
      background-image: url("@/assets/body/230152159231144131.gif");
      background-size: 100% 100%;
      background-repeat: no-repeat;
    }
}

.zhjf-container {
  width: 100%;
  height: 100%;
  background-image: url("@/assets/head/bg.png");
  .hly-head {
    position: absolute;
    z-index: 1;
    top: 0px;
    height: 119px;
    width: 100%;
    background-image: url("@/assets/head/head.png");
    background-size: 100% 100%;
    background-repeat: no-repeat;
    display: flex;

    &-left {
      font-family: "PangMenZhengDao";
      flex: 1;
      display: flex;
      justify-content: center;
      align-items: center;
      .menu {
        width: 193px;
        height: 50px;
        background-image: url("@/assets/head/left-menu.png");
        background-size: 100% 100%;
        background-repeat: no-repeat;
        cursor: pointer;
        div {
          margin-top: 10px;
          font-weight: bolder;
          color: transparent;
          background-clip: text;
          background-image: linear-gradient(to bottom, #fff, #7aaef2);
        }
      }
      .menu-active {
        background-image: url("@/assets/head/left-menu-active.png");
      }
    }
    &-center {
      font-family: "PangMenZhengDao";
      flex: 1;
      display: flex;
      justify-content: center;
      align-items: center;
      div {
        font-size: 22px;
        margin-bottom: 40px;
        font-weight: bolder;
        color: transparent;
        background-clip: text;
        background-image: linear-gradient(to bottom, #fff, #7aaef2);
      }
    }
    &-right {
      font-family: "PangMenZhengDao";
      flex: 1;
      display: flex;
      justify-content: center;
      align-items: center;
      .menu {
        width: 193px;
        height: 50px;
        background-image: url("@/assets/head/right-menu.png");
        background-size: 100% 100%;
        background-repeat: no-repeat;
        cursor: pointer;
        div {
          margin-top: 10px;
          font-weight: bolder;
          color: transparent;
          background-clip: text;
          background-image: linear-gradient(to bottom, #fff, #7aaef2);
        }
      }
      .time {
        width: 163px;
        height: 42px;
        background-image: url("@/assets/head/time.png");
        background-size: 100% 100%;
        background-repeat: no-repeat;
        cursor: pointer;
        margin: 0px 15px 10px 15px;
        display: flex;
        flex-direction: column;
        .topTime {
          font-size: 10px;
          margin-top: 5px;
          font-weight: bolder;
          color: transparent;
          background-clip: text;
          background-image: linear-gradient(to bottom, #fff, #7aaef2);
        }
        .bottomTime {
          font-size: 20px;
          font-weight: bolder;
          color: transparent;
          background-clip: text;
          background-image: linear-gradient(to bottom, #fff, #7aaef2);
        }
      }
    }
  }
  .hly-body {
    position: absolute;
    z-index: 0;
    top: 0px;
    height: 100%;
    width: 100%;
    .content-main {
      height: 100%;
      width: 100%;
      position: absolute;
    }
    .content-chart-left {
      position: absolute;
      top: 110px;
      left: 0px;
      height: calc(100% - 110px);
      width: 440px;
      display: flex;
      flex-direction: column;
      padding-left: 20px;
      &-item {
        flex: 1;
        display: flex;
        flex-direction: column;
        &-head {
          width: 440px;
          height: 36px;
          background-image: url("@/assets/body/科技数据框091.png");
          background-size: 100% 100%;
          background-repeat: no-repeat;
          display: flex;
          justify-content: start;
          align-items: center;
          div {
            margin-left: 30px;
            font-weight: bolder;
            color: transparent;
            background-clip: text;
            background-image: linear-gradient(to bottom, #fff, #7aaef2);
          }
        }
        &-body {
          width: 420px;
          padding: 10px;
          height: calc(100% - 76px);
          align-items: end;
          background: #061321a3;
          border-radius: 5px;
          border: 1px solid #061321;
          display: flex;
          flex-direction: column;
          .textTest {
            position: absolute;
            font-family: PangMenZhengDao;
            font-size: 14px;
            color: transparent;
            background-clip: text;
            background-image: linear-gradient(to bottom, #fff, #7aaef2);
          }
          &-chart {
            width: calc(100% - 20px);
            flex: 1;
          }
          &-info2 {
            background-image: url("@/assets/body/左二.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 100%;
            height: 100%;
          }
          &-info3 {
            background-image: url("@/assets/body/左一.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 74px;
            height: 74px;
            position: absolute;
            left: 15px;
            top: 40px;
            &-icon {
              background-image: url("@/assets/body/icon.png");
              background-size: 100% 100%;
              background-repeat: no-repeat;
              width: 29px;
              height: 37px;
              position: absolute;
              left: 20px;
              top: 10px;
            }
          }
          &-info4 {
            background-image: url("@/assets/body/左一.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 74px;
            height: 74px;
            position: absolute;
            left: 15px;
            top: 150px;
            &-icon {
              background-image: url("@/assets/body/icon.png");
              background-size: 100% 100%;
              background-repeat: no-repeat;
              width: 29px;
              height: 37px;
              position: absolute;
              left: 20px;
              top: 10px;
            }
          }
          &-info5 {
            background-image: url("@/assets/body/左一.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 74px;
            height: 74px;
            position: absolute;
            right: 150px;
            top: 40px;
            &-icon {
              background-image: url("@/assets/body/icon.png");
              background-size: 100% 100%;
              background-repeat: no-repeat;
              width: 29px;
              height: 37px;
              position: absolute;
              left: 20px;
              top: 10px;
            }
          }
          &-info6 {
            background-image: url("@/assets/body/左一.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 74px;
            height: 74px;
            position: absolute;
            right: 150px;
            top: 150px;
            &-icon {
              background-image: url("@/assets/body/icon.png");
              background-size: 100% 100%;
              background-repeat: no-repeat;
              width: 29px;
              height: 37px;
              position: absolute;
              left: 20px;
              top: 10px;
            }
          }
        }
      }
    }
    .content-chart-center {
      position: absolute;
      top: 110px;
      left: calc((100% - 793px) / 2);
      width: 793px;
      height: 56px;
      background-image: url("@/assets/body/-s-指标遮罩.png");
      background-size: 100% 100%;
      background-repeat: no-repeat;
      display: flex;
      justify-content: center;
      align-items: center;
      .item-one {
        flex: 1;
        height: 100%;
        display: flex;
        .img {
          width: 60px;
          height: 56px;
          background-image: url("@/assets/body/监控.png");
          background-size: 100% 100%;
          background-repeat: no-repeat;
        }
        .text {
          width: calc(100% - 60px);
          height: 56px;
          display: flex;
          flex-direction: column;
          position: relative;
          .top {
            position: absolute;
            top: 12px;
            left: 5px;
            color: #57d3a4;
            font-family: "PangMenZhengDao";
            font-weight: bolder;
            span {
              color: #01adcb;
              font-size: 10px;
              font-weight:normal;
            }
          }
          .bottom {
            position: absolute;
            bottom: 12px;
            left: 5px;
            color: #01adcb;
            font-family: "PangMenZhengDao";
            font-weight: bolder;
            font-size: 10px;
          }
        }
      }
    }
    .content-chart-right {
      position: absolute;
      top: 110px;
      right: 0px;
      height: calc(100% - 110px);
      width: 440px;
      display: flex;
      flex-direction: column;
      align-items: end;
      &-item {
        flex: 1;
        display: flex;
        flex-direction: column;
        padding-right: 20px;
        &-head {
          width: 440px;
          height: 36px;
          align-items: end;
          background-image: url("@/assets/body/科技数据框091.png");
          background-size: 100% 100%;
          background-repeat: no-repeat;
          display: flex;
          justify-content: start;
          align-items: center;
          div {
            margin-left: 30px;
            font-weight: bolder;
            color: transparent;
            background-clip: text;
            background-image: linear-gradient(to bottom, #fff, #7aaef2);
          }
        }
        &-body {
          width: 440px;
          height: calc(100% - 56px);
          align-items: end;
          background: #061321a3;
          border-radius: 5px;
          border: 1px solid #061321;
          position: relative;
          &-info {
            position: absolute;
            background-image: url("@/assets/body/右一.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 100%;
            height: 100%;
          }
          &-text {
            left: 190px;
            position: absolute;
            font-family: "PangMenZhengDao";
            padding: 10px;
            font-size: 12px;
            text-align: left;
          }
          &-info2 {
            position: absolute;
            background-image: url("@/assets/body/右二.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 100%;
            height: 100%;
          }
          &-info3 {
            background-image: url("@/assets/body/右三.png");
            background-size: 100% 100%;
            background-repeat: no-repeat;
            width: 400px;
            height: 191px;
            position: absolute;
            top: 40px;
            left: 20px;
            font-family: PangMenZhengDao;
            font-size: 18px;
            div {
              color: transparent;
              background-clip: text;
              background-image: linear-gradient(to bottom, #fff, #7aaef2);
            }
          }
        }
      }
    }
  }
  .hly-load {
    position: absolute;
    z-index: 3;
  }
}
</style>
