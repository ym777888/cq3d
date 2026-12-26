<script setup lang="ts">
/** 个人报表按会话请求服务端定点汇总，切换区间时不展示旧区间的数据。 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  CalendarClock,
  ChevronLeft,
  CircleAlert,
  Check,
} from "lucide-vue-next";
import { api, member } from "../session";
import { clock } from "../store";

type Summary = Record<
  "deposit" | "withdrawal" | "bet" | "payout" | "rebate" | "profit",
  string
>;
const ranges = {
  today: "今天",
  yesterday: "昨天",
  week: "本周",
  month: "本月",
  lastMonth: "上月",
};
type Range = keyof typeof ranges;
const props = defineProps<{ embedded?: boolean }>();
const route = useRoute(),
  router = useRouter();
const range = computed<Range>(() =>
  typeof route.query.range === "string" &&
  Object.hasOwn(ranges, route.query.range)
    ? (route.query.range as Range)
    : "today",
);
const sheet = ref<HTMLDialogElement>(),
  data = ref<Summary>(),
  error = ref("");
const stats = computed(() => {
  const d = data.value;
  // 本站尚未开通赠送、红包及代理返点，不能将人工调账或代理收入归入会员盈亏。
  return [
    ["充值", d?.deposit],
    ["提现", d?.withdrawal],
    ["投注", d?.bet],
    ["派彩", d?.payout],
    ["投注返水", d?.rebate],
    ["赠送", d ? "0.00" : undefined],
    ["抢/发红包", d ? "0.00/0.00" : undefined],
    ["盈亏", d?.profit],
  ];
});
let sequence = 0;
async function load() {
  const id = ++sequence;
  data.value = undefined;
  error.value = "";
  try {
    const result = await api<Summary>("personalReport", "member", {
      account: member.value,
      range: range.value,
    });
    if (id === sequence) data.value = result;
  } catch (e) {
    if (id === sequence) error.value = (e as Error).message;
  }
}
function select(key: Range) {
  sheet.value?.close();
  if (range.value === key) void load();
  else
    router.replace({ path: route.path, query: { ...route.query, range: key } });
}
function back() {
  if (props.embedded) return router.replace("/reports");
  if (router.options.history.state.back) router.back();
  else router.replace("/mobile/profile");
}
function resume() {
  if (!document.hidden) void load();
}
onMounted(() => {
  void load();
  document.addEventListener("visibilitychange", resume);
});
watch([range, () => clock.day], load);
onUnmounted(() => {
  ++sequence;
  document.removeEventListener("visibilitychange", resume);
});
</script>
<template>
  <main class="personal-report">
    <header>
      <button aria-label="返回" @click="back">
        <ChevronLeft :stroke-width="1.5" />
      </button>
      <h1>个人报表</h1>
      <button aria-haspopup="dialog" @click="sheet?.showModal()">
        <CalendarClock :size="17" />{{ ranges[range] }}
      </button>
    </header>
    <div class="profit" aria-live="polite">
      <span>盈亏</span><strong>{{ data?.profit ?? "—" }}</strong>
    </div>
    <div class="formula">
      <CircleAlert :size="15" />盈亏计算方式：派彩+返水+红包+赠送+代理返点-投注
    </div>
    <button v-if="error" class="retry" @click="load">
      {{ error }}，点击重试
    </button>
    <dl :aria-busy="!data && !error">
      <div v-for="[label, value] in stats" :key="label">
        <dt>{{ label }}</dt>
        <dd>{{ value ?? "—" }}</dd>
      </div>
    </dl>
    <dialog ref="sheet" aria-label="选择报表日期" @click.self="sheet?.close()">
      <div>
        <button
          v-for="(label, key) in ranges"
          :key="key"
          :aria-pressed="key === range"
          @click="select(key)"
        >
          {{ label }}<Check v-if="key === range" :size="18" />
        </button>
      </div>
    </dialog>
  </main>
</template>
<style scoped>
.personal-report {
  container-type: inline-size;
  margin: auto;
  max-width: 500px;
  min-height: 100dvh;
  background: #fff;
}
header,
.profit,
.formula {
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(100deg, #aa2b1a, #86200f);
}
header {
  height: clamp(44px, 14cqw, 60px);
  position: relative;
}
header h1 {
  font-size: clamp(17px, 5.4cqw, 23px);
  font-weight: 400;
  margin: 0;
}
header button {
  position: absolute;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 5cqw;
  height: 100%;
}
header button:last-child {
  left: auto;
  right: 0;
  font-size: clamp(14px, 4.2cqw, 18px);
  padding-right: 7cqw;
}
.profit {
  background: linear-gradient(100deg, #86200f, #aa2b1a);
  height: 37cqw;
  flex-direction: column;
  font-size: 8cqw;
  gap: 3cqw;
}
.profit strong {
  font-weight: 400;
  max-width: 98%;
  overflow-wrap: anywhere;
}
.formula {
  font-size: 3.42cqw;
  gap: 0.6cqw;
  min-height: 8.4cqw;
  border-top: 1px solid #ffffff26;
}
.formula svg {
  width: 4.7cqw;
  height: 4.7cqw;
}
dl {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  color: #666;
  font-size: 4.4cqw;
}
dl div {
  display: flex;
  flex-direction: column-reverse;
  justify-content: center;
  text-align: center;
  gap: 1.6cqw;
  min-height: 26.5cqw;
  border-bottom: 1px solid #e6e6e6;
}
dl div:nth-child(odd) {
  border-right: 1px solid #e6e6e6;
}
dd {
  color: #ee8b24;
  margin: 0;
  overflow-wrap: anywhere;
}
dialog {
  border: 0;
  padding: 0 0 env(safe-area-inset-bottom);
  margin: auto auto 0;
  width: min(100%, 500px);
  max-width: none;
  max-height: 90dvh;
  color: #333;
}
dialog::backdrop {
  background: #0008;
}
dialog button,
.retry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0 16px;
  min-height: 48px;
  border-bottom: 1px solid #eee;
  font-size: 16px;
}
dialog svg {
  color: #48a852;
}
.retry {
  color: #a52518;
  font-size: 14px;
  justify-content: center;
}
</style>
