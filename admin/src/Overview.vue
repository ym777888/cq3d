<script setup>
/** 统计同一日期区间内的有效注单，按天和按彩种交叉核对。 */
import { computed, ref, onMounted, onBeforeUnmount, watchEffect } from "vue";
import {
  Tickets,
  Coin,
  Clock,
  TrendCharts,
  Right,
} from "@element-plus/icons-vue";
import { init, use } from "echarts/core";
import { LineChart } from "echarts/charts";
import { TooltipComponent, GridComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { dateOf, stats } from "./model";
use([LineChart, TooltipComponent, GridComponent, CanvasRenderer]);
const props = defineProps(["db"]);
defineEmits(["go"]);
const range = ref("近 7 天"),
  chart = ref();
const days = computed(() =>
  Array.from({ length: range.value === "近 7 天" ? 7 : 30 }, (_, i) =>
    dateOf(i),
  ).reverse(),
);
const orders = computed(() =>
  props.db.orders.filter((r) => days.value.includes(r.date)),
);
const total = computed(() => stats(orders.value));
const shares = computed(() =>
  props.db.games
    .map((r) => r.game)
    .map((game) => ({
      game,
      ...stats(orders.value.filter((r) => r.game === game)),
    }))
    .sort((a, b) => b.amount - a.amount),
);
const cards = [
  ["有效注单", "count", Tickets],
  ["注单金额", "amount", Coin],
  ["未结金额", "pending", Clock],
  ["会员输赢", "net", TrendCharts],
];
const colors = ["#3168f5", "#14b69c", "#8b6ce8", "#f7a643", "#5fa9ea"];
let observer, plot;
onMounted(() => {
  plot = init(chart.value);
  observer = new ResizeObserver(() => plot.resize());
  observer.observe(chart.value);
  watchEffect(() => {
    const series = days.value.map((day) =>
      stats(orders.value.filter((r) => r.date === day)),
    );
    plot.setOption({
      color: colors,
      grid: { left: 5, right: 22, top: 14, bottom: 4, containLabel: true },
      tooltip: { trigger: "axis" },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: days.value.map((d) => d.slice(5).replace("-", "/")),
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { color: "#8190a6", margin: 14 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { type: "dashed", color: "#e6ecf5" } },
        axisLabel: { color: "#8190a6" },
      },
      series: ["amount", "prize"].map((k, i) => ({
        name: i ? "派奖金额" : "注单金额",
        type: "line",
        smooth: 0.32,
        data: series.map((r) => r[k]),
        symbolSize: 6,
        lineStyle: { width: 3 },
        areaStyle: {
          color: {
            type: "linear",
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: colors[i] + "44" },
              { offset: 1, color: colors[i] + "00" },
            ],
          },
        },
      })),
    });
  });
});
onBeforeUnmount(() => {
  observer.disconnect();
  plot.dispose();
});
</script>
<template>
  <div class="heading">
    <h2>运营概览</h2>
    <el-radio-group v-model="range"
      ><el-radio-button
        v-for="s in ['近 7 天', '近 30 天']"
        :key="s"
        :value="s"
        >{{ s }}</el-radio-button
      ></el-radio-group
    >
  </div>
  <div class="cards">
    <section v-for="([label, key, icon], i) in cards" :key="key">
      <div class="row">
        <span>{{ label }}</span><el-icon
          :style="{ color: colors[i], background: colors[i] + '16' }"
          ><component :is="icon"
        /></el-icon>
      </div>
      <strong>{{
        total[key].toLocaleString("zh-CN", { minimumFractionDigits: i ? 2 : 0 })
      }}</strong>
    </section>
  </div>
  <div class="charts">
    <section>
      <div class="row">
        <h3>注单趋势</h3>
        <small><i />注单金额　<i style="background: #14b69c" />派奖金额</small>
      </div>
      <div class="plot" ref="chart" />
    </section>
    <section>
      <h3>彩种金额占比</h3>
      <div v-for="(r, i) in shares" :key="r.game" class="share">
        <div class="row">
          <span>{{ r.game }}</span><b
            >{{ ((100 * r.amount) / (total.amount || 1)).toFixed(1) }}%</b
          >
        </div>
        <el-progress
          :percentage="(100 * r.amount) / (total.amount || 1)"
          :show-text="false"
          :color="colors[i]"
        />
      </div>
    </section>
  </div>
  <section>
    <div class="row">
      <h3>最新注单</h3>
      <el-button
        link
        type="primary"
        :icon="Right"
        @click="$emit('go', 'orders')"
        >全部注单</el-button
      >
    </div>
    <slot />
  </section>
</template>
