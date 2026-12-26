<script setup>
/** 开奖进程与采集日志。只有目标实例变更且心跳正常时才确认重启成功。 */
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Refresh, SwitchButton } from "@element-plus/icons-vue";
import { operatorApi } from "./operator";
import { clockTime } from "./monitor";

const narrow = window.matchMedia("(max-width: 650px)");
const compact = ref(narrow.matches);
function resize() {
  compact.value = narrow.matches;
}
const sources = { latest: "实时查询", date: "历史补采", page: "网页核对" };
const labels = {
  ok: "获取成功",
  waiting: "等待开奖",
  request: "请求失败",
  invalid: "数据无效",
  conflict: "结果冲突",
  save: "写入失败",
  ignored: "已跳过",
};
const data = ref(null),
  kind = ref(""),
  result = ref(""),
  page = ref(1),
  error = ref(""),
  loading = ref(false),
  sending = ref(false),
  target = ref("");
const service = computed(() => data.value?.service);
const starting = computed(
  () => !!target.value || service.value?.pending || sending.value,
);
const status = computed(() =>
  error.value
    ? "连接异常"
    : starting.value
      ? "重启中"
      : !service.value
        ? "连接中"
        : service.value.online
          ? "运行中"
          : "已离线",
);
let timer,
  request = 0,
  deadline = 0,
  disposed = false;
const stamp = (ms) =>
  ms == null
    ? "—"
    : new Date(ms + 28800000).toISOString().slice(0, 19).replace("T", " ");
/** 筛选和翻页请求可以替换未完成的轮询，旧响应不可覆盖新数据。 */
async function refresh() {
  const seq = ++request;
  loading.value = true;
  try {
    const response = await operatorApi("lotteryStatus", {
      kind: kind.value,
      result: result.value,
      page: page.value,
    });
    if (seq !== request || disposed) return;
    data.value = response;
    error.value = "";
    if (target.value) {
      if (
        response.service.online &&
        response.service.instance !== target.value
      ) {
        target.value = "";
        ElMessage.success("开奖服务已重启");
      } else if (Date.now() > deadline) {
        target.value = "";
        ElMessage.warning("未收到新实例心跳，请检查开奖服务");
      }
    }
  } catch (e) {
    if (seq === request) error.value = e.message;
  } finally {
    if (seq === request) loading.value = false;
  }
}
function filter() {
  page.value = 1;
  void refresh();
}
/** 重启绑定确认时的实例，避免并发操作重复重启。 */
async function restart() {
  const instance = service.value.instance;
  try {
    await ElMessageBox.confirm(
      "重启期间将暂停受理新投注，已有订单会在恢复后继续结算。",
      "重启开奖服务？",
      {
        type: "warning",
        confirmButtonText: "确认重启",
        cancelButtonText: "取消",
      },
    );
  } catch {
    return;
  }
  if (disposed) return;
  sending.value = true;
  try {
    await operatorApi("restartLottery", { instance });
    if (disposed) return;
    target.value = instance;
    deadline = Date.now() + 30000;
  } catch (e) {
    if (!disposed) ElMessage.error(e.message);
  } finally {
    sending.value = false;
    if (!disposed) void refresh();
  }
}
onMounted(() => {
  narrow.addEventListener("change", resize);
  void refresh();
  timer = setInterval(() => {
    if (!document.hidden && !loading.value && !sending.value) void refresh();
  }, 3000);
});
onBeforeUnmount(() => {
  narrow.removeEventListener("change", resize);
  disposed = true;
  request++;
  clearInterval(timer);
});
</script>
<template>
  <div class="lottery">
    <div class="heading">
      <h2>开奖服务</h2>
      <div>
        <el-button :icon="Refresh" :loading="loading && !data" @click="refresh"
          >刷新</el-button
        >
        <el-button
          type="primary"
          :icon="SwitchButton"
          :loading="starting"
          :disabled="!service?.online || !!error || starting"
          @click="restart"
          >重启服务</el-button
        >
      </div>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="service && !service.online && !starting" role="alert">
      未收到有效心跳，请在服务器检查开奖进程。
    </p>
    <p
      v-else-if="
        service?.online && service.manualSettlement === false && !starting
      "
      role="alert"
    >
      当前开奖进程未声明支持手动结算，请更新并重启开奖服务。已排队的主单将自动处理，无需重复提交。
    </p>
    <div class="cards">
      <section>
        <span>运行状态</span
        ><strong
          :class="{
            healthy: status === '运行中',
            failed: error || status === '已离线',
          }"
          >{{ status }}</strong
        >
      </section>
      <section>
        <span>服务心跳</span
        ><strong>{{ clockTime(service?.heartbeat) }}</strong>
      </section>
      <section>
        <span>最近成功采集</span><strong>{{ clockTime(service?.last) }}</strong>
      </section>
      <section>
        <span>实时连续失败</span
        ><strong :class="{ failed: service?.failures }">{{
          service?.failures ?? "—"
        }}</strong>
      </section>
    </div>
    <section class="details">
      <span>启动时间　{{ stamp(service?.started) }}</span>
      <span>已知缺期　{{ service?.gaps ?? "—" }}</span>
      <span>待核查日期　{{ service?.days ?? "—" }}</span>
    </section>
    <section v-if="service?.games?.length" class="details">
      <span v-for="game in service.games" :key="game.title">
        {{ game.title }}　{{ game.feed ? game.phase : "未接入正式采集" }}
        {{ game.feed && game.period ? "第 " + game.period + " 期" : "" }}
      </span>
    </section>
    <section>
      <div class="heading">
        <h3>采集日志</h3>
        <div class="controls">
          <el-select
            v-model="kind"
            placeholder="全部类型"
            aria-label="采集类型"
            @change="filter"
          >
            <el-option label="全部类型" value="" />
            <el-option
              v-for="(label, key) in sources"
              :key="key"
              :label="label"
              :value="key"
            />
          </el-select>
          <el-select
            v-model="result"
            placeholder="全部结果"
            aria-label="采集结果"
            @change="filter"
          >
            <el-option label="全部结果" value="" /><el-option
              label="获取成功"
              value="ok"
            /><el-option label="等待开奖" value="waiting" /><el-option
              label="失败"
              value="failed"
            /><el-option label="已跳过" value="ignored" />
          </el-select>
        </div>
      </div>
      <el-table :data="data?.logs || []" empty-text="暂无采集日志" row-key="id">
        <el-table-column
          v-if="compact"
          label="采集记录（北京）"
          min-width="150"
        >
          <template #default="{ row }">
            <b>{{ sources[row.kind] }}</b>
            <div>{{ row.time }}</div>
            <div v-if="row.dayKey">查询日期 {{ row.dayKey }}</div>
            <div v-if="row.expectedPeriod">
              预期 {{ row.expectedPeriod }} 期
            </div>
            <div v-if="row.period">
              返回 {{ row.period }} 期　{{ row.digits?.split("").join(" · ") }}
            </div>
            <small>{{ row.records }} 期 · {{ row.duration }} ms</small>
          </template>
        </el-table-column>
        <template v-else>
          <el-table-column
            prop="time"
            label="采集时间（北京）"
            min-width="185"
          />
          <el-table-column label="采集类型" min-width="110"
            ><template #default="{ row }">{{
              sources[row.kind]
            }}</template></el-table-column
          >
          <el-table-column label="查询日期" min-width="105"
            ><template #default="{ row }">{{
              row.dayKey || "—"
            }}</template></el-table-column
          >
          <el-table-column label="预期期号" min-width="105"
            ><template #default="{ row }">{{
              row.expectedPeriod || "—"
            }}</template></el-table-column
          >
          <el-table-column label="返回期号" min-width="105"
            ><template #default="{ row }">{{
              row.period || "—"
            }}</template></el-table-column
          >
          <el-table-column label="最新号码" min-width="100"
            ><template #default="{ row }">{{
              row.digits?.split("").join(" · ") || "—"
            }}</template></el-table-column
          >
          <el-table-column prop="records" label="返回期数" min-width="95" />
          <el-table-column label="耗时" min-width="100"
            ><template #default="{ row }"
              >{{ row.duration }} ms</template
            ></el-table-column
          >
        </template>
        <el-table-column
          label="采集结果"
          :width="compact ? 95 : 108"
          fixed="right"
          ><template #default="{ row }"
            ><el-tag
              :type="
                row.outcome === 'ok'
                  ? 'success'
                  : row.outcome === 'waiting'
                    ? 'warning'
                    : row.outcome === 'ignored'
                      ? 'info'
                      : 'danger'
              "
              >{{ labels[row.outcome] }}</el-tag
            ></template
          ></el-table-column
        >
      </el-table>
      <el-pagination
        v-model:current-page="page"
        :page-size="20"
        :total="data?.total || 0"
        layout="total, prev, pager, next"
        :pager-count="5"
        @current-change="refresh"
      />
    </section>
  </div>
</template>
<style scoped>
.heading,
.details {
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 18px;
}
.details,
.controls {
  display: flex;
  align-items: center;
  gap: 12px 24px;
}
.controls {
  gap: 10px;
}
.controls .el-select {
  width: 130px;
}
.healthy {
  color: #14a78e;
}
.failed,
[role="alert"] {
  color: #df5050;
}
.el-pagination {
  margin-top: 18px;
  justify-content: flex-end;
  overflow: auto;
}
@media (max-width: 650px) {
  .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .controls {
    width: 100%;
  }
  .controls .el-select {
    flex: 1;
    min-width: 0;
  }
  .el-pagination {
    justify-content: flex-start;
  }
}
</style>
