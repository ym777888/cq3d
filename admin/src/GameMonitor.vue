<script setup>
/** 只读游戏监控。心跳来自状态机，统计来自正式订单和房间连接，不发管理员续期请求。 */
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import {
  Refresh,
  Monitor,
  User,
  Warning,
  Timer,
} from "@element-plus/icons-vue";
import { operatorApi } from "./operator";
import { clockTime, countdown } from "./monitor";

const data = ref(null),
  loading = ref(false),
  error = ref(""),
  time = ref(Date.now());
let polling,
  clock,
  offset = 0,
  disposed = false;
const stale = computed(
  () => !!error.value || (!!data.value && time.value - data.value.now > 8000),
);
const games = computed(() => data.value?.games || []);
const lottery = computed(() => data.value?.lottery);
const alerts = computed(() =>
  games.value.flatMap((g) =>
    g.alerts.map((message) => g.title + " · " + message),
  ),
);
const cards = computed(() => [
  [
    "服务连接",
    stale.value ? "已中断" : data.value ? "在线" : "连接中",
    Monitor,
    stale.value ? "#df5050" : "#14a78e",
  ],
  [
    "开盘彩种",
    games.value.filter((g) => g.state === "open").length +
      " / " +
      games.value.length,
    Timer,
    "#3067ed",
  ],
  ["在线会员", data.value?.online, User, "#8b6ce8"],
  [
    "当前告警",
    alerts.value.length,
    Warning,
    alerts.value.length ? "#df5050" : "#718098",
  ],
]);
const money = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
/** 请求互斥。后台标签页暂停轮询，恢复可见时立即校时。 */
async function refresh() {
  if (loading.value || document.hidden || disposed) return;
  loading.value = true;
  try {
    const result = await operatorApi("monitor");
    if (disposed) return;
    data.value = result;
    offset = result.now - Date.now();
    time.value = result.now;
    error.value = "";
  } catch {
    error.value = "监控数据获取失败，正在自动重试";
  } finally {
    loading.value = false;
  }
}
onMounted(() => {
  void refresh();
  polling = setInterval(refresh, 3000);
  clock = setInterval(() => (time.value = Date.now() + offset), 500);
  document.addEventListener("visibilitychange", refresh);
});
onBeforeUnmount(() => {
  disposed = true;
  clearInterval(polling);
  clearInterval(clock);
  document.removeEventListener("visibilitychange", refresh);
});
</script>
<template>
  <div class="monitor">
    <div class="heading">
      <h2>游戏监控</h2>
      <div class="controls">
        <small>每 3 秒刷新 · {{ clockTime(data?.now) }}</small>
        <el-button :icon="Refresh" :loading="loading && !data" @click="refresh"
          >刷新</el-button
        >
      </div>
    </div>
    <div class="cards">
      <section v-for="([title, value, icon, color], i) in cards" :key="title">
        <div class="row">
          <div>
            <span>{{ title }}</span
            ><strong
              :style="{
                color: i === 0 || (i === 3 && value) ? color : undefined,
              }"
              >{{ i && (!data || stale) ? "—" : value }}</strong
            >
          </div>
          <el-icon :style="{ color, background: color + '15' }"
            ><component :is="icon"
          /></el-icon>
        </div>
      </section>
    </div>
    <section v-if="lottery && !stale" class="lottery-status">
      <strong>开奖服务</strong>
      <el-tag :type="lottery.online ? 'success' : 'danger'">{{
        lottery.online ? "在线" : "离线"
      }}</el-tag>
      <span>心跳 {{ clockTime(lottery.at) }}</span>
      <span>最近采集 {{ clockTime(lottery.last) }}</span>
      <span>实时连续失败 {{ lottery.failures ?? "—" }}</span>
      <span>PC28 已知缺期 {{ lottery.gaps ?? "—" }}</span>
      <span>待核查日期 {{ lottery.days ?? "—" }}</span>
      <span>待结算订单 {{ lottery.pending }}</span>
      <el-tag v-if="lottery.historyFailed" type="danger">历史补采异常</el-tag>
      <el-tag v-if="lottery.pageFailed" type="warning"
        >开奖页不可用，使用日期接口</el-tag
      >
    </section>
    <section v-if="stale" role="alert" class="warning">
      {{ error || "监控数据已过期，正在重新连接" }}
    </section>
    <section v-else-if="alerts.length" role="alert" class="warning">
      <div v-for="msg in alerts" :key="msg">{{ msg }}</div>
    </section>
    <section>
      <div class="row">
        <h3>彩种运行状态</h3>
        <a class="draw-url" href="#games">彩种管理 →</a>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>彩种 / 当前期号</th>
              <th>阶段</th>
              <th>调度心跳</th>
              <th>距封盘</th>
              <th>距开奖</th>
              <th>在线</th>
              <th>本期下注</th>
              <th>上期开奖</th>
            </tr>
          </thead>
          <tbody v-if="data && !stale">
            <tr v-for="g in games" :key="g.game">
              <td>
                <b>{{ g.title }}</b
                ><small>{{ g.period || "—" }}</small>
              </td>
              <td>
                <el-tag
                  :type="
                    g.state === 'open'
                      ? 'success'
                      : g.state === 'closed'
                        ? 'warning'
                        : g.state === 'scheduled'
                          ? 'primary'
                          : 'info'
                  "
                  >{{ g.phase }}</el-tag
                >
              </td>
              <td>
                <i
                  :class="{
                    failed: g.heartbeat == null || time - g.heartbeat > 5000,
                  }"
                ></i
                >{{ clockTime(g.heartbeat) }}
              </td>
              <td>
                {{
                  g.state === "closed" ? "已封盘" : countdown(g.closes, time)
                }}
              </td>
              <td>{{ countdown(g.draw, time) }}</td>
              <td>{{ g.online }} 人</td>
              <td>
                {{ g.period ? money.format(g.amount) : "—"
                }}<small v-if="g.period">{{ g.players }} 人</small>
              </td>
              <td>
                <template v-if="g.previous">
                  <div v-if="g.previous.digits" class="digits">
                    <b v-for="(n, i) in g.previous.digits" :key="i">{{ n }}</b>
                  </div>
                  <template v-else>未发布</template>
                  <small>{{ g.previous.period }}</small>
                </template>
                <template v-else>—</template>
              </td>
            </tr>
          </tbody>
          <tbody v-else>
            <tr>
              <td colspan="8">
                {{ stale ? "暂无实时数据" : "正在获取状态…" }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <small class="foot"
        >北京时间 · 在线按会员去重 · 本期下注不含撤单和测试消息</small
      >
    </section>
  </div>
</template>
<style scoped>
.heading,
.controls {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.warning {
  color: #b64b21;
  border-color: #f8dabc;
  background: #fff8ee;
  padding: 13px 20px;
  line-height: 1.8;
  margin-bottom: 18px;
}
.scroll {
  overflow: auto;
  margin: 18px 0 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
  white-space: nowrap;
  text-align: left;
  font-size: 14px;
  color: #304461;
}
th {
  background: #f5f8fc;
  color: #60728e;
  font-weight: 600;
}
td,
th {
  padding: 14px 10px;
  border-bottom: 1px solid #eef2f7;
}
td small {
  display: block;
  font-size: 12px;
  margin-top: 5px;
}
tbody tr:hover {
  background: #f7faff;
}
td i {
  display: inline-block;
  width: 7px;
  height: 7px;
  background: #14b69c;
  border-radius: 50%;
  margin-right: 6px;
}
td i.failed {
  background: #df5050;
}
.digits {
  display: flex;
  gap: 4px;
}
.digits b {
  display: grid;
  place-items: center;
  background: #eaf1ff;
  color: #3067ed;
  width: 22px;
  height: 22px;
  border-radius: 50%;
}
.lottery-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  font-size: 14px;
}
.foot {
  line-height: 1.6;
}
@media (max-width: 600px) {
  .controls {
    gap: 6px;
  }
  .cards .el-icon {
    display: none;
  }
  td:first-child,
  th:first-child {
    position: sticky;
    left: 0;
    background: #f5f8fc;
    z-index: 1;
  }
}
</style>
