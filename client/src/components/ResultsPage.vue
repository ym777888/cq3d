<script setup lang="ts">
/** 开奖结果按彩种、日期和期次查询，展示参考页的和值、跨度与各位属性。 */
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "../session";
import { availableGames, store, results, clock } from "../store";
const props = defineProps<{ game: string }>(),
  route = useRoute(),
  router = useRouter(),
  game = ref(String(route.query.game || props.game)),
  date = ref(String(route.query.date || "")),
  period = ref(""),
  page = ref(1),
  size = ref(20);
const positions = computed(() =>
  game.value === "重庆时时彩" ? [..."万千佰拾个"] : [..."佰拾个"],
);
const schedule = computed(() =>
  store.games.find((g) => g.title === game.value),
);
/** 单日一期的起止同刻代表开奖分界点，避免显示成零时长。 */
const scheduleLabel = computed(() => {
  const row = schedule.value;
  if (!row?.opens || !row.closes) return "";
  if (game.value === "重庆时时彩" && row.mode === "reference")
    return "北京时间每日 59 期，00:30–03:10、07:30–23:50 每 20 分钟开奖";
  if (row.opens === row.closes)
    return "每日 " + row.closes + " 开奖（北京时间）";
  const zone =
    row.zone === "America/Los_Angeles"
      ? "太平洋时间 PDT/PST"
      : row.zone === "Asia/Taipei"
        ? "台北时间"
        : row.zone;
  return (
    "运营时段 " +
    row.opens +
    " – " +
    (row.closes < row.opens ? "次日 " : "") +
    row.closes +
    "（" +
    zone +
    "）"
  );
});
/** 仅展示公开查询链接，不将外站地址当作开奖数据源。 */
const official = computed(() => {
  try {
    const url = new URL(schedule.value?.url || "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
});
const history = ref<typeof store.draws | null>(null),
  loadError = ref("");
let request = 0;
/** 历史查询独立于余额刷新，切换彩种后丢弃先前的延迟响应。 */
async function loadHistory() {
  const id = ++request;
  loadError.value = "";
  try {
    const data = await api<typeof store.draws>("drawHistory", "member", {
      game: game.value,
    });
    if (id === request) history.value = data;
  } catch (e) {
    if (id === request) loadError.value = (e as Error).message;
  }
}
watch(
  [game, () => clock.day],
  () => {
    history.value = null;
    page.value = 1;
    void loadHistory();
  },
  { immediate: true },
);
const rows = computed(() =>
  results(game.value, date.value, history.value ?? store.draws).filter(
    (r) =>
      (!date.value || r.time.startsWith(date.value.replaceAll("-", "/"))) &&
      (!period.value || String(r.period).includes(period.value)),
  ),
);
watch([game, date], () => {
  page.value = 1;
  router.replace({
    path: "/results",
    query: {
      layout: route.query.layout,
      game: game.value,
      date: date.value || undefined,
    },
  });
});
watch([period, size], () => (page.value = 1));
</script>
<template>
  <section class="panel">
    <div class="reference-page-title">
      <button @click="router.push('/results')">← 开奖结果</button>　{{
        game
      }}开奖记录
    </div>
    <div class="reference-filter">
      <span v-if="scheduleLabel">{{ scheduleLabel }}</span>
      <a
        v-if="official"
        class="table-link"
        :href="official"
        target="_blank"
        rel="noopener noreferrer"
        >官方开奖查询 ↗</a
      >
    </div>
    <div class="reference-filter">
      <label
        >游戏<select v-model="game">
          <option v-for="g in availableGames" :key="g">{{ g }}</option>
        </select></label
      ><label>日期<input type="date" v-model="date" /></label
      ><label>期次<input v-model="period" placeholder="输入期号" /></label
      ><button
        class="primary"
        @click="
          page = 1;
          loadHistory();
        "
      >
        查询</button
      ><button
        class="secondary"
        @click="
          date = '';
          period = '';
        "
      >
        重置
      </button>
    </div>
    <p v-if="loadError" role="alert">{{ loadError }}</p>
    <div class="table-scroll">
      <table class="reference-results">
        <thead>
          <tr>
            <th>期数</th>
            <th>时间</th>
            <th v-for="n in positions">{{ n }}位</th>
            <th>总和</th>
            <th>跨度</th>
            <th
              v-for="n in positions.flatMap((v) =>
                ['大小', '单双', '质合'].map((k) => v + k),
              )"
            >
              {{ n }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in rows.slice((page - 1) * size, page * size)"
            :key="r.period"
          >
            <td>{{ r.period }}</td>
            <td>{{ r.time }}</td>
            <td v-for="(n, i) in r.nums" :key="i">
              <b
                class="result-number"
                :class="['ball-red', 'ball-green', 'ball-blue'][i % 3]"
                >{{ n }}</b
              >
            </td>
            <td class="red-text">
              <strong>{{ r.sum }}</strong>
            </td>
            <td>{{ r.span }}</td>
            <template v-for="(n, i) in r.nums" :key="i"
              ><td :class="n >= 5 ? 'red-text' : 'blue-text'">
                {{ n >= 5 ? "大" : "小" }}
              </td>
              <td :class="n % 2 ? 'red-text' : 'blue-text'">
                {{ n % 2 ? "单" : "双" }}
              </td>
              <td>{{ [2, 3, 5, 7].includes(n) ? "质" : "合" }}</td></template
            >
          </tr>
        </tbody>
      </table>
      <div v-if="!rows.length" class="empty">暂无开奖结果</div>
    </div>
    <div class="pagination">
      <select v-model.number="size">
        <option :value="20">20条/页</option>
        <option :value="50">50条/页</option></select
      ><span>共 {{ rows.length }} 条</span
      ><button :disabled="page <= 1" @click="page--">上一页</button
      ><b>{{ page }} / {{ Math.max(1, Math.ceil(rows.length / size)) }}</b
      ><button :disabled="page * size >= rows.length" @click="page++">
        下一页
      </button>
    </div>
  </section>
</template>
