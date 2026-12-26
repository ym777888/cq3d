<script setup lang="ts">
/** 所有房间的聊天面板与 PC28 点击版共用期次、报价和确认单。只有二次确认才请求扣款。 */
import { computed, ref, watch, onMounted } from "vue";
import { Grid3X3, Pencil } from "lucide-vue-next";
import { games } from "../catalog";
import ChatPicker from "./ChatPicker.vue";
import { api, member, syncMember } from "../session";
import { store } from "../store";
import { inputCents, stakeCents } from "../room";
type Rate = {
  play: string;
  choice: string;
  label: string;
  odds: string;
  minimum: string;
  maximum: string;
};
type Entry = { label: string; cents: number; odds: string };
const props = defineProps<{
  game: string;
  board: boolean;
  period: string;
  open: boolean;
}>();
const emit = defineEmits<{
  back: [];
  notice: [message: string];
  presets: [];
}>();
const picker = ref(false),
  group = ref(""),
  selected = ref<string[]>([]),
  amount = ref(props.board ? "" : "100"),
  rates = ref<Rate[]>([]),
  remainingCents = ref<number | null>(null),
  loading = ref(false),
  busy = ref(false),
  error = ref(""),
  position = ref("");
const review = ref<{
  items: Entry[];
  period: string;
  requestKey: string;
  source: "selection" | "chat";
  account: string;
} | null>(null);
const options = Array.from({ length: 28 }, (_, n) => "和值" + n);
const extra = [
  "极大",
  "极小",
  "红波",
  "绿波",
  "蓝波",
  "大单",
  "大双",
  "豹子",
  "顺子",
  "对子",
  "小单",
  "小双",
  "庄",
  "庄对",
  "和",
  "闲对",
  "闲",
];
const sides = ["大", "小", "单", "双"];
const positions = ["百", "十", "个"];
import type { Choice } from "./picker";
const catalog = ref<Choice[]>([]);
const code = computed(
  () =>
    store.games.find((g) => g.title === props.game)?.id ??
    games.find((g) => g.name === props.game)?.id,
);
const grid = computed(() =>
  position.value
    ? [..."0123456789"].map((n) => position.value + n)
    : [...options, ...extra],
);
const price = computed(() => new Map(rates.value.map((v) => [v.label, v])));
const total = computed(() =>
  review.value
    ? review.value.items.reduce((n, v) => n + v.cents, 0)
    : selected.value.length * inputCents(amount.value),
);
/** 正好用完剩余额度可提交，已无额度或整单超额时立即阻止确认。 */
const roundWarning = computed(() => {
  const left = remainingCents.value;
  if (loading.value || left === null) return "";
  if (left === 0 || total.value > left)
    return (
      "已达到每轮最大限注，本期剩余可下注 " + (left / 100).toFixed(2) + " 元"
    );
  return "";
});
const money = (v: number) => String(v / 100);
const display = (v: string) => (v.startsWith("和值") ? v.slice(2) : v);
function color(label: string) {
  const n = Number(display(label));
  return [1, 2, 7, 8, 12, 13, 18, 19, 23, 24].includes(n)
    ? "red"
    : [0, 5, 6, 11, 16, 17, 21, 22, 27].includes(n)
      ? "green"
      : "blue";
}
let seq = 0;
/** 仅采用最近一次请求的报价，切换面板后忽略先前的延迟响应。 */
async function refresh() {
  const id = ++seq;
  loading.value = true;
  try {
    if (!code.value) throw Error("彩种无效");
    const account = member.value;
    const next = await api<
      | Rate[]
      | {
          rates: Rate[];
          catalog?: typeof catalog.value;
          balance: number;
          remainingCents: number | null;
        }
    >("pcBook", "member", { game: code.value, withBudget: true });
    if (seq !== id || member.value !== account) return;
    catalog.value = Array.isArray(next) ? [] : (next.catalog ?? []);
    rates.value = Array.isArray(next) ? next : next.rates;
    remainingCents.value = Array.isArray(next) ? null : next.remainingCents;
    if (!Array.isArray(next)) store.balance = next.balance;
  } catch (e) {
    if (seq === id) {
      catalog.value = [];
      rates.value = [];
      error.value = (e as Error).message;
    }
  } finally {
    if (seq === id) loading.value = false;
  }
}
function clear() {
  selected.value = [];
  amount.value = props.board ? "" : "100";
  review.value = null;
  error.value = "";
  position.value = "";
  group.value = "";
}
function togglePicker(on: boolean) {
  picker.value = on;
  error.value = "";
  if (on) void refresh();
}
onMounted(() => {
  if (props.board) void refresh();
});
watch(
  () => props.board,
  () => {
    clear();
    togglePicker(false);
    if (props.board) void refresh();
  },
);
watch(
  () => props.period,
  (p, old) => {
    if (old === p || busy.value) return;
    const hadDraft = selected.value.length || review.value;
    clear();
    if (hadDraft) error.value = "期次已切换，请重新选号";
    if (props.board || picker.value) void refresh();
  },
);
function pick(label: string) {
  error.value = "";
  if (!price.value.has(label)) {
    error.value = label + "未开放";
    void refresh();
    return;
  }
  selected.value = selected.value.includes(label)
    ? selected.value.filter((x) => x !== label)
    : [...selected.value, label];
  if (props.board && !selected.value.length) amount.value = "";
}
/** 快捷键只调整每注金额。先取所选玩法的共同区间，均分时向下取整到分。 */
function adjust(action: string) {
  error.value = "";
  const count = selected.value.length;
  const chosen = selected.value.map((label) => price.value.get(label));
  if (chosen.some((r) => !r)) {
    error.value = "所选玩法已停用，请重置后重新选择";
    return;
  }
  const minimum = Math.max(
    100,
    ...chosen.map((r) => Math.round(Number(r!.minimum) * 100)),
  );
  const maximum = Math.min(
    10000000,
    ...chosen.map((r) => Math.round(Number(r!.maximum) * 100)),
  );
  if (minimum > maximum) {
    error.value = "所选玩法的单注限额不一致，请分开下注";
    return;
  }
  const current = stakeCents(amount.value);
  let value: number;
  if (action === "+" || action === "-") {
    value = Math.max(
      minimum,
      Math.min(maximum, current + (action === "+" ? 10000 : -10000)),
    );
  } else {
    if (!count) {
      error.value = "请先选择玩法";
      return;
    }
    if (action === "最小") value = minimum;
    else if (action === "最大") value = maximum;
    else {
      const balance = Math.round(store.balance * 100);
      const budget = Math.min(
        action === "一半" ? Math.floor(balance / 2) : balance,
        remainingCents.value ?? Infinity,
      );
      value = Math.min(maximum, Math.floor(budget / count));
      // 可用金额不足最低投注额时不能擅自增加实际使用的余额。
      if (value < minimum) {
        error.value =
          action + "可用金额不足，每注至少 " + money(minimum) + " 元";
        return;
      }
    }
  }
  amount.value = money(value);
}
/** 确认单冻结当前期号和赔率。切换期号后不能沿用旧草稿。 */
function prepare() {
  error.value = "";
  try {
    if (loading.value || roundWarning.value) return;
    if (!props.open) throw Error("当前未开盘");
    const lines = selected.value.map((label) => ({
      label,
      cents: stakeCents(amount.value),
    }));
    if (!lines.length) throw Error("请先选择玩法");
    const items = lines.map((v) => {
      const r = price.value.get(v.label);
      if (!r) throw Error(v.label + "未开放");
      if (
        !v.cents ||
        v.cents < Math.round(Number(r.minimum) * 100) ||
        v.cents > Math.round(Number(r.maximum) * 100)
      )
        throw Error(
          v.label + "单注限额 " + r.minimum + " 至 " + r.maximum + " 元",
        );
      return { ...v, odds: r.odds };
    });
    if (
      items.reduce((n, v) => n + v.cents, 0) > Math.round(store.balance * 100)
    )
      throw Error("可用余额不足");
    const requestKey = Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      (n) => n.toString(16).padStart(2, "0"),
    ).join("");
    review.value = {
      items,
      requestKey,
      period: props.period,
      account: member.value,
      source: props.board ? "selection" : "chat",
    };
  } catch (e) {
    error.value = (e as Error).message;
  }
}
/** 重试复用原请求编号，收到正式回执后才刷新余额和未结记录。 */
async function submit() {
  const draft = review.value;
  if (!draft || busy.value || !props.open || draft.period !== props.period)
    return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api<{ batch: string; balance: number }>(
      "submit",
      "member",
      { ...draft, game: code.value },
    );
    if (member.value !== draft.account) return;
    store.balance = result.balance;
    clear();
    togglePicker(false);
    emit("back");
    emit("notice", "下单成功 · 注单 " + result.batch);
    void syncMember().catch(() => emit("notice", "已受理，请在未结明细核对"));
  } catch (e) {
    error.value = (e as Error).message;
    // 连接中断、异常响应或服务端错误时，无法确定事务是否提交，保留原确认单供重试。
    const status = (e as { status?: number }).status;
    if (!status || status < 400 || status >= 500 || status === 408)
      error.value = "回执未收到，请先核对未结明细。重试将使用同一请求编号";
    else {
      review.value = null;
      void refresh();
    }
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="pc-orders" :class="{ full: board }">
    <template v-if="board">
      <nav class="tabs">
        <button
          v-for="p in ['', ...positions]"
          :key="p"
          :class="{ on: position === p }"
          @click="position = p"
        >
          {{ p ? p + "位" : "主势盘" }}</button><button
          class="back"
          @click="emit('back')"
        >
          返回群聊
        </button>
      </nav>
      <div class="choices">
        <div class="grid">
          <button
            v-for="v in grid"
            :key="v"
            :aria-pressed="selected.includes(v)"
            :aria-label="v"
            :class="{ picked: selected.includes(v) }"
            @click="pick(v)"
          >
            <span v-if="v.startsWith('和值')" class="ball" :class="color(v)">{{
              display(v)
            }}</span><span v-else>{{ v }}</span>
            <small>{{ price.get(v)?.odds || "—" }}</small>
          </button>
        </div>
        <div class="grid four">
          <button
            v-for="v in sides.map((x) => position + x)"
            :key="v"
            :aria-pressed="selected.includes(v)"
            :class="{ picked: selected.includes(v) }"
            @click="pick(v)"
          >
            {{ v }}<small>{{ price.get(v)?.odds || "—" }}</small>
          </button>
        </div>
      </div>
    </template>
    <div v-else class="composer">
      <button aria-label="打开聊天下注" @click="togglePicker(true)">
        <Grid3X3 :size="24" />
      </button>
      <input
        aria-label="聊天下注"
        placeholder="点击选择玩法"
        :value="selected.join('、')"
        readonly
        @click="togglePicker(true)"
        @keydown.enter="togglePicker(true)"
      />
      <button class="bet" @click="togglePicker(true)">下注</button>
    </div>
    <ChatPicker
      v-if="picker && !review"
      v-model:group="group"
      v-model:amount="amount"
      :game="game"
      :catalog="catalog"
      :rates="rates"
      :selected="selected"
      :loading="loading"
      :open="open"
      :error="error"
      :round-warning="roundWarning"
      @close="togglePicker(false)"
      @pick="pick"
      @adjust="adjust"
      @reset="clear"
      @prepare="prepare"
      @update:amount="error = ''"
    />
    <p
      v-if="
        board &&
        !review &&
        (roundWarning || error || !open || (!rates.length && !loading))
      "
      class="error"
      role="status"
    >
      {{ roundWarning || error || (!open ? "当前未开盘" : "暂无已开放玩法") }}
    </p>
    <div v-if="board && selected.length" class="amount">
      <div class="count">
        已选 <b>{{ selected.length }}</b> 注　<b>{{ money(total) }}</b> 元
      </div>
      <div class="chips">
        <button
          v-for="v in store.presets"
          :key="v"
          :class="{ on: amount === String(v) }"
          @click="
            amount = String(v);
            error = '';
          "
        >
          {{ v }}</button><button
          aria-label="编辑快捷金额"
          @click="emit('presets')"
        >
          <Pencil :size="15" />
        </button>
      </div>
      <div class="buttons">
        <input
          v-model="amount"
          aria-label="每注金额"
          inputmode="decimal"
          maxlength="9"
          placeholder="每注金额"
        /><button @click="clear()">取消</button
        ><button
          class="primary"
          :disabled="!open || !amount || loading || !!roundWarning"
          @click="prepare"
        >
          确认
        </button>
      </div>
    </div>
    <Teleport to="body"
      ><div
        v-if="review"
        class="pc-confirm"
        role="dialog"
        aria-label="确认下单"
      >
        <section>
          <h3>{{ game }} · 第{{ review.period }}期</h3>
          <div class="lines">
            <div v-for="(line, i) in review.items" :key="i">
              <strong>{{ line.label }}</strong><span>赔率 {{ line.odds }}</span
              ><b>{{ money(line.cents) }} 元</b>
            </div>
          </div>
          <p>
            共 {{ review.items.length }} 注，合计 <b>{{ money(total) }} 元</b>
          </p>
          <p class="error" v-if="error || !open">{{ error || "本期已封盘" }}</p>
          <div class="buttons">
            <button
              :disabled="busy"
              @click="
                review = null;
                error = '';
              "
            >
              返回修改</button
            ><button class="primary" :disabled="busy || !open" @click="submit">
              {{ busy ? "提交中…" : "确认扣款下单" }}
            </button>
          </div>
        </section>
      </div></Teleport
    >
  </div>
</template>
<style scoped>
.pc-orders,
.pc-confirm {
  font:
    14px Arial,
    "Microsoft YaHei",
    sans-serif;
  color: #333;
  background: white;
}
.pc-orders {
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.pc-orders.full {
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
}
button,
input {
  font: inherit;
  color: inherit;
  min-width: 0;
}
button {
  background: #fff;
  border: 0;
  cursor: pointer;
  display: flex;
  justify-content: center;
  align-items: center;
  flex-direction: column;
  gap: 2px;
  min-height: 32px;
  padding: 3px;
}
button:active {
  background: #eaf2ff;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
small {
  font-size: 11px;
  color: #ca3534;
  font-variant-numeric: tabular-nums;
}
.composer,
.buttons,
.chips,
.tabs {
  display: flex;
  align-items: center;
  gap: 5px;
}
.composer {
  background: #f7f7f7;
  border-top: 1px solid #d7d7d7;
  padding: 4px 5px max(4px, env(safe-area-inset-bottom));
  color: #737980;
}
.composer input {
  flex: 1;
  border-radius: 5px;
  border: 1px solid #ddd;
  height: 34px;
  padding: 0 6px;
  cursor: pointer;
}
.composer .bet {
  background: #b42110;
  color: white;
  border-radius: 4px;
  width: 21%;
  height: 34px;
}
.tabs {
  border-bottom: 1px solid #e6e6e6;
  flex: none;
  gap: 0;
}
.tabs button {
  flex: 1;
  color: #396eac;
  font-size: 13px;
  white-space: nowrap;
}
.tabs .back {
  flex: 1.4;
}
.tabs .on,
.chips .on,
.primary {
  background: #346eae;
  color: white;
}
.choices {
  overflow: auto;
  flex: 1;
  min-height: 95px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 1px;
  background: #e8e9ed;
}
.grid button {
  min-height: clamp(42px, 6vh, 57px);
  font-size: 13px;
}
.grid.four {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-block: 1px solid #e8e9ed;
}
.ball {
  width: 21px;
  height: 21px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #fff;
  box-shadow:
    inset 0 3px 6px #ffffff69,
    inset 0 -2px 4px #0001;
}
.red {
  background: #dc342b;
}
.green {
  background: #5cba35;
}
.blue {
  background: #4177df;
}
.picked {
  background: #ffcc56;
}
.error {
  font-size: 13px;
  color: #af342a;
  background: #fff6ed;
  padding: 6px 10px;
  margin: 0;
  text-align: center;
}
.amount {
  text-align: center;
  padding: 0 9px 10px;
  box-shadow: 0 -2px 9px #24345118;
}
.count {
  display: inline-block;
  background: #62666b;
  color: white;
  border-radius: 16px;
  font-size: 12px;
  margin: -8px auto 5px;
  position: relative;
  padding: 4px 14px;
}
.count b {
  color: #ffe473;
}
.chips {
  overflow: auto;
  padding: 3px 0 9px;
}
.chips button,
.buttons button,
.buttons input {
  border: 1px solid #b7c7da;
  border-radius: 22px;
  flex: 1;
  color: #376ba8;
  text-align: center;
  min-height: 34px;
}
.chips button {
  flex: 1 0 42px;
  font-size: 12px;
  min-height: 29px;
}
.chips button:last-child {
  border: 0;
  flex-basis: 25px;
}
.chips .on,
.buttons .primary {
  color: white;
  border-color: #346eae;
}
.buttons input {
  flex: 1.4;
  color: #222;
}
.pc-confirm {
  position: fixed;
  inset: 0;
  z-index: 4000;
  background: #17233777;
  display: grid;
  place-items: center;
  padding: 16px;
}
.pc-confirm section {
  border-radius: 12px;
  padding: 16px;
  width: min(100%, 385px);
  background: white;
  box-sizing: border-box;
}
.pc-confirm h3 {
  margin: 0 0 12px;
  font-size: 16px;
  color: #346eae;
}
.lines {
  max-height: 44dvh;
  overflow: auto;
}
.lines div {
  display: flex;
  justify-content: space-between;
  border-bottom: 1px solid #eee;
  padding: 10px 0;
}
.lines span {
  color: #687282;
}
.pc-confirm p {
  margin: 12px 0;
}
.pc-confirm p b {
  color: #c63c36;
}
</style>
