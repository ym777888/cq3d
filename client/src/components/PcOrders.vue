<script setup lang="ts">
/** 加拿大 PC28 两种录入方式共用期次、报价和确认单。只有二次确认才请求扣款。 */
import { computed, ref, watch, onMounted } from "vue";
import {
  Grid3X3,
  Delete,
  ChevronLeft,
  ChevronRight,
  Pencil,
  CornerDownLeft,
} from "lucide-vue-next";
import { api, member, syncMember } from "../session";
import { store } from "../store";
import { pcLines, stakeCents } from "../room";
type Rate = { label: string; odds: string; minimum: string; maximum: string };
type Entry = { label: string; cents: number; odds: string };
const props = defineProps<{ board: boolean; period: string; open: boolean }>();
const emit = defineEmits<{
  back: [];
  notice: [message: string];
  presets: [];
  expand: [open: boolean];
}>();
const keyboard = ref(false),
  text = ref(""),
  selected = ref<string[]>([]),
  amount = ref(""),
  rates = ref<Rate[]>([]),
  loading = ref(false),
  busy = ref(false),
  error = ref(""),
  offset = ref(0),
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
const keys = [
  "=",
  "豹子",
  "顺子",
  "对子",
  "删除",
  "大",
  "1",
  "2",
  "3",
  "大单",
  "小",
  "4",
  "5",
  "6",
  "大双",
  "单",
  "7",
  "8",
  "9",
  "小单",
  "双",
  "极大",
  "0",
  "极小",
  "小双",
  "庄",
  "庄对",
  "和",
  "闲对",
  "闲",
  "红波",
  "绿波",
  "蓝波",
  ".",
  "换行",
];
const grid = computed(() =>
  position.value
    ? [..."0123456789"].map((n) => position.value + n)
    : [...options, ...extra],
);
const price = computed(() => new Map(rates.value.map((v) => [v.label, v])));
const total = computed(() =>
  review.value
    ? review.value.items.reduce((n, v) => n + v.cents, 0)
    : selected.value.length * stakeCents(amount.value),
);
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
    const next = await api<Rate[]>("pcBook", "member");
    if (seq === id) rates.value = next;
  } catch (e) {
    if (seq === id) {
      rates.value = [];
      error.value = (e as Error).message;
    }
  } finally {
    if (seq === id) loading.value = false;
  }
}
function clear() {
  text.value = "";
  selected.value = [];
  amount.value = "";
  review.value = null;
  error.value = "";
  position.value = "";
  offset.value = 0;
}
function toggleKeyboard(on: boolean) {
  keyboard.value = on;
  emit("expand", on);
  if (on) void refresh();
}
onMounted(() => {
  if (props.board) void refresh();
});
watch(
  () => props.board,
  () => {
    clear();
    toggleKeyboard(false);
    if (props.board) void refresh();
  },
);
watch(
  () => props.period,
  (p, old) => {
    if (!old || old === p || busy.value) return;
    const hadDraft = selected.value.length || text.value || review.value;
    clear();
    if (hadDraft) error.value = "期次已切换，请重新选号";
    if (props.board || keyboard.value) void refresh();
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
  if (!selected.value.length) amount.value = "";
}
function key(value: string) {
  error.value = "";
  if (value === "删除") text.value = text.value.slice(0, -1);
  else if (value === "换行") text.value += "\n";
  else text.value += value.startsWith("和值") ? value + "=" : value;
}
/** 确认单冻结当前期号和赔率。切换期号后不能沿用旧草稿。 */
function prepare() {
  error.value = "";
  try {
    if (!props.open) throw Error("当前未开盘");
    const lines = props.board
      ? selected.value.map((label) => ({
          label,
          cents: stakeCents(amount.value),
        }))
      : pcLines(text.value);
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
      { ...draft, game: "pc28" },
    );
    if (member.value !== draft.account) return;
    store.balance = result.balance;
    clear();
    toggleKeyboard(false);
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
  <div class="pc-orders" :class="{ full: board || keyboard }">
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
    <template v-else-if="keyboard">
      <div class="editor">
        <header>
          <span>第{{ period }}期</span
          ><button @click="toggleKeyboard(false)">收起</button>
        </header>
        <textarea
          v-model="text"
          aria-label="下单内容"
          placeholder="每行一注，例如 大50 或 和值17=20"
          maxlength="2600"
          spellcheck="false"
        />
        <div class="actions">
          <button
            @click="
              text = '';
              error = '';
            "
          >
            清空</button
          ><button
            class="primary"
            :disabled="!open || loading || !rates.length || !text.trim()"
            @click="prepare"
          >
            下注
          </button>
        </div>
      </div>
    </template>
    <div v-else class="composer">
      <button aria-label="打开下单键盘" @click="toggleKeyboard(true)">
        <Grid3X3 :size="24" />
      </button>
      <input
        aria-label="下单指令"
        :value="text.replaceAll('\n', ' ')"
        readonly
        @click="toggleKeyboard(true)"
      />
      <button
        class="rules"
        @click="
          text
            ? toggleKeyboard(true)
            : $router.push({ path: '/rules', query: { game: '加拿大PC28' } })
        "
      >
        {{ text ? "下注" : "规则" }}
      </button>
    </div>
    <p
      v-if="
        (keyboard || board) &&
        !review &&
        (error || !open || (!rates.length && !loading))
      "
      class="error"
      role="status"
    >
      {{ error || (!open ? "当前未开盘" : "暂无已开放玩法") }}
    </p>
    <template v-if="keyboard">
      <div class="strip">
        <button
          aria-label="上一组和值"
          @click="offset = Math.max(0, offset - 6)"
        >
          <ChevronLeft :size="17" />
        </button>
        <button
          v-for="v in options.slice(offset, offset + 6)"
          :key="v"
          @click="key(v)"
        >
          和{{ display(v) }}<small>{{ price.get(v)?.odds || "—" }}</small>
        </button>
        <button
          aria-label="下一组和值"
          @click="offset = Math.min(24, offset + 6)"
        >
          <ChevronRight :size="17" />
        </button>
      </div>
      <div class="keys">
        <button
          v-for="v in keys"
          :key="v"
          :aria-label="v"
          :class="{
            digit: /^\d$/.test(v),
            utility: ['删除', '=', '换行'].includes(v),
          }"
          @click="key(v)"
        >
          <Delete v-if="v === '删除'" :size="18" /><CornerDownLeft
            v-else-if="v === '换行'"
            :size="18"
          /><template v-else>{{ v }}</template>
          <small v-if="price.has(v)">{{ price.get(v)?.odds }}</small>
        </button>
      </div>
    </template>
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
        ><button class="primary" :disabled="!open || !amount" @click="prepare">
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
          <h3>加拿大PC28 · 第{{ review.period }}期</h3>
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
input,
textarea {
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
.actions,
header,
.buttons,
.chips,
.tabs,
.strip {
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
.composer .rules {
  background: #18aa24;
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
.grid,
.keys {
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
.editor {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 116px;
  background: #f0eafb;
}
header,
.actions {
  padding: 3px 8px;
  justify-content: space-between;
  color: #3669ac;
  font-size: 13px;
}
header button,
.actions button {
  background: transparent;
  padding: 0 10px;
  min-height: 26px;
}
header button,
.actions .primary {
  background: #346eae;
  color: #fff;
  border-radius: 4px;
}
textarea {
  border: 0;
  border-bottom: 1px dashed #c7bfd6;
  flex: 1;
  min-height: 48px;
  resize: none;
  background: transparent;
  font-size: 15px;
  line-height: 1.45;
  padding: 5px 9px;
  outline-offset: -2px;
}
.strip,
.keys {
  background: #d7dbe2;
  padding: 3px;
  gap: 3px;
  flex: none;
}
.strip {
  padding-bottom: 0;
}
.strip button {
  flex: 1;
  border-radius: 4px;
  color: #286245;
  font-size: 12px;
}
.strip button:first-child,
.strip button:last-child {
  background: transparent;
  flex: 0 0 20px;
  color: #708098;
}
.keys button {
  border-radius: 5px;
  color: #28562a;
  min-height: clamp(30px, 5.1dvh, 44px);
  box-shadow: 0 1px 1px #0002;
}
.keys small,
.strip small {
  color: #676767;
  font-size: 10px;
}
.keys .digit {
  font-size: 21px;
  color: #507fc0;
  font-weight: bold;
}
.keys .utility {
  background: #b9c1cc;
  color: #2d3849;
}
.keys button:last-child {
  background: #619bd8;
  color: #fff;
}
.keys {
  padding-bottom: max(4px, env(safe-area-inset-bottom));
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
