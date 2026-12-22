<script setup lang="ts">
/** 参考站未结／已结主单和详单页，筛选与下钻共享会员订单快照。 */
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  availableGames,
  store,
  clock,
  orderGroups,
  type Order,
} from "../store";
import { syncMember } from "../session";
const props = defineProps<{ settled: boolean }>(),
  emit = defineEmits<{ notice: [text: string]; detail: [order: Order] }>(),
  route = useRoute(),
  router = useRouter();
const query = ref(String(route.query.search || "")),
  game = ref(String(route.query.game || "全部")),
  date = ref(String(route.query.date ?? (props.settled ? clock.day : ""))),
  page = ref(1),
  size = ref(20),
  status = ref(String(route.query.status || "全部"));
const view = computed(() => (route.query.view === "detail" ? "详单" : "主单"));
// 旧链接或后台停用可能使当前筛选失效。“全部”仍保留会员历史订单。
watch(
  [game, availableGames],
  ([selected, enabled]) => {
    if (selected !== "全部" && !enabled.includes(selected)) game.value = "全部";
  },
  { immediate: true },
);
const rows = computed(() =>
  store.orders.filter(
    (o) =>
      (props.settled ? o.status !== "未结算" : o.status === "未结算") &&
      (route.query.effective !== "1" || o.status !== "已撤销") &&
      (game.value === "全部" || o.game === game.value) &&
      (!date.value ||
        (o.finished || o.time).startsWith(date.value.replaceAll("-", "/"))) &&
      (status.value === "全部" || o.status === status.value) &&
      (!route.query.master || (o.batch || o.id) === route.query.master) &&
      (!query.value ||
        `M${o.batch || ""} ${o.id}${o.content}${o.tag}`.includes(query.value)),
  ),
);
const grouped = computed(() => orderGroups(rows.value, view.value === "详单"));
const current = computed(() =>
  grouped.value.slice((page.value - 1) * size.value, page.value * size.value),
);
const estimate = computed(() =>
  grouped.value.reduce((sum, row) => sum + row.estimate, 0),
);
const amount = computed(() => rows.value.reduce((s, o) => s + o.amount, 0)),
  prize = computed(() => rows.value.reduce((s, o) => s + o.prize, 0));
const summary = computed(() =>
  availableGames.value.map((g) => {
    const items = rows.value.filter((o) => o.game === g);
    return {
      game: g,
      count: items.length,
      amount: items.reduce((s, o) => s + o.amount, 0),
    };
  }),
);
watch([() => route.fullPath, () => props.settled], () => {
  page.value = 1;
  game.value = String(route.query.game || "全部");
  date.value = String(route.query.date ?? (props.settled ? clock.day : ""));
  query.value = String(route.query.search || "");
  status.value = String(route.query.status || "全部");
});
watch([query, game, date, status, size], () => (page.value = 1));
/** 主单下钻产生可回退地址；按批次展示本次提交的明细。 */
function details(o: Order) {
  router.push({
    path: route.path,
    query: {
      ...route.query,
      date: date.value,
      game: game.value,
      search: query.value,
      status: status.value,
      view: "detail",
      master: o.batch || o.id,
    },
  });
}
/** 主单和详单切换时移除单笔下钻条件。 */
function switchView(v: string) {
  router.push({
    path: route.path,
    query: {
      ...route.query,
      view: v === "详单" ? "detail" : "main",
      master: undefined,
      date: date.value,
      game: game.value,
      search: query.value,
      status: status.value,
    },
  });
}
/** 清除筛选和下钻，并恢复默认订单列表。 */
function reset() {
  query.value = "";
  game.value = "全部";
  date.value = "";
  status.value = "全部";
  router.replace({
    path: route.path,
    query: {
      date: "",
      view: route.query.view,
      layout: route.query.layout,
      from: route.query.from,
    },
  });
}
</script>
<template>
  <div class="reference-orders">
    <aside class="order-statistics">
      <h3>{{ settled ? "已结统计" : "未结统计" }}</h3>
      <button
        v-for="s in summary"
        :class="{ active: game === s.game }"
        @click="game = s.game"
      >
        <span>{{ s.game }}</span
        ><b>{{ s.count }}笔</b><strong>{{ s.amount.toFixed(2) }}</strong>
      </button>
      <div class="order-stat-total">
        合计 <strong>{{ amount.toFixed(2) }}</strong
        ><small>{{ rows.length }} 笔</small>
      </div>
    </aside>
    <section class="panel">
      <div class="subtabs">
        <button
          v-for="t in ['主单', '详单']"
          :class="{ active: view === t }"
          @click="switchView(t)"
        >
          {{ settled ? "已结" : "未结" }}{{ t }}
        </button>
      </div>
      <div class="reference-filter">
        <label
          >游戏<select v-model="game" aria-label="选择游戏">
            <option>全部</option>
            <option v-for="g in availableGames" :key="g">{{ g }}</option>
          </select></label
        ><label
          >{{ settled ? "完成日期" : "下注日期"
          }}<input type="date" v-model="date" /></label
        ><label v-if="settled"
          >状态<select v-model="status">
            <option>全部</option>
            <option>已中奖</option>
            <option>未中奖</option>
            <option>已撤销</option>
          </select></label
        ><label
          >查询<input v-model="query" placeholder="单号、内容、标签" /></label
        ><button class="primary" @click="page = 1">查询</button
        ><button class="secondary" @click="reset">重置</button>
      </div>
      <div v-if="route.query.master" class="drilldown-bar">
        主单 M{{ String(route.query.master).slice(0, 10) }}
        <button @click="switchView('主单')">返回主单</button>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>{{ view === "主单" ? "主单号" : "注单号" }} / 下注时间</th>
              <th>游戏 / 期次</th>
              <th>投注内容</th>
              <th>{{ view === "主单" ? "笔数/金额" : "金额 / 赔率" }}</th>
              <template v-if="settled"
                ><th>中笔/中额</th>
                <th>退水</th>
                <th>结果</th></template
              >
              <th>状态</th>
              <th>{{ settled ? "备注" : "标签" }}</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in current" :key="o.id">
              <td>
                <button
                  class="table-link"
                  @click="view === '主单' ? details(o) : emit('detail', o)"
                >
                  {{
                    view === "主单"
                      ? "M" + (o.batch || o.id).slice(0, 10)
                      : o.id
                  }}</button
                ><small>{{ o.time }}</small>
              </td>
              <td>
                {{ o.game }}<small>{{ o.period }}期</small>
              </td>
              <td>{{ o.content }}</td>
              <td>{{ o.count }} / {{ o.amount.toFixed(2) }}</td>
              <template v-if="settled"
                ><td>{{ o.wins }} / {{ o.prize.toFixed(2) }}</td>
                <td>{{ o.estimate.toFixed(2) }}</td>
                <td :class="o.prize - o.valid >= 0 ? 'positive' : 'negative'">
                  {{
                    (o.status === "已撤销" ? 0 : o.prize - o.valid).toFixed(2)
                  }}
                </td></template
              >
              <td>
                <span
                  class="badge"
                  :class="{
                    success: o.status === '已中奖',
                    neutral: o.status === '已撤销',
                  }"
                  >{{ o.label }}</span
                >
              </td>
              <td>{{ o.tag || "—" }}</td>
              <td>
                <button
                  class="text-button"
                  v-if="o.count === 1"
                  @click="emit('detail', o)"
                >
                  详情</button
                ><button
                  v-if="view === '主单'"
                  class="text-button"
                  @click="details(o)"
                >
                  详单
                </button>
              </td>
            </tr>
            <tr v-if="current.length" class="total-row">
              <td>本次查询合计</td>
              <td>{{ rows.length }}笔</td>
              <td></td>
              <td>{{ amount.toFixed(2) }}</td>
              <template v-if="settled"
                ><td>{{ prize.toFixed(2) }}</td>
                <td>{{ estimate.toFixed(2) }}</td>
                <td>
                  {{
                    (
                      prize -
                      rows
                        .filter((o) => o.status !== "已撤销")
                        .reduce((s, o) => s + o.amount, 0)
                    ).toFixed(2)
                  }}
                </td></template
              >
              <td colspan="3"></td>
            </tr>
          </tbody>
        </table>
        <div v-if="!current.length" class="empty">
          没有符合条件的记录<button class="text-button" @click="reset">
            清除筛选
          </button>
        </div>
      </div>
      <div class="pagination">
        <select v-model.number="size">
          <option :value="20">20条/页</option>
          <option :value="50">50条/页</option></select
        ><span>共 {{ grouped.length }} 条</span
        ><button :disabled="page <= 1" @click="page--">上一页</button
        ><b>{{ page }} / {{ Math.max(1, Math.ceil(grouped.length / size)) }}</b
        ><button :disabled="page * size >= grouped.length" @click="page++">
          下一页
        </button>
      </div>
    </section>
  </div>
</template>
