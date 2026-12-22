<script setup lang="ts">
/** 每个彩种独立的房间。下单与展示分离，受理后由服务器推送。 */
import { computed, ref, onMounted, onUnmounted, nextTick, watch } from "vue";
import { Bot, ChevronRight } from "lucide-vue-next";
import { useGameFeed } from "../game-feed";
import { roomTimeline, type Snapshot } from "../live-room";
import { clock } from "../store";

import PcOrders from "./PcOrders.vue";
import AvatarSprite from "./AvatarSprite.vue";

const props = defineProps<{ game: string; initialBoard?: boolean }>();
const emit = defineEmits<{
  board: [];
  presets: [];
  notice: [text: string];
}>();

const pc = computed(() => props.game === "加拿大PC28");
const board = ref(!!props.initialBoard),
  expanded = ref(false);
const canOrder = computed(
  () =>
    !!snapshot.value?.period &&
    snapshot.value.phase === "已开盘" &&
    !!snapshot.value.closes &&
    current.value + clock.offset < snapshot.value.closes &&
    !error.value,
);
/** PC28 在房间内切换视图，返回聊天时滚动到最新消息。 */
function changeView(value: boolean) {
  board.value = value;
  expanded.value = false;
  if (!value) void nextTick(bottom);
}
const { snapshot, error } = useGameFeed();
const feed = ref<HTMLElement | null>(null),
  unread = ref(false);
// 倒计时仅展示服务器给出的截止点，客户端不推算期号或改变游戏状态。
const current = ref(Date.now());
let timer: ReturnType<typeof setInterval>;
/** 顶栏和聊天区共用校时后的剩余秒数，等待开奖时停在零。 */
function secondsLeft(end: number) {
  return Math.max(0, Math.ceil((end - current.value - clock.offset) / 1000));
}
const drawSeconds = computed(() =>
  snapshot.value?.draw ? secondsLeft(snapshot.value.draw) : null,
);
/** 封盘与开奖分开倒计时，截止后等服务端广播，不在浏览器自行跳期。 */
function countdown(end?: number | null) {
  if (!end) return "";
  const left = secondsLeft(end);
  const parts = [Math.floor(left / 60) % 60, left % 60];
  if (left >= 3600) parts.unshift(Math.floor(left / 3600));
  return parts.map((n) => String(n).padStart(2, "0")).join(":");
}
const time = (ms: number) =>
  new Date(ms + 28800000).toISOString().slice(11, 19);
function bottom() {
  if (feed.value) feed.value.scrollTop = feed.value.scrollHeight;
  unread.value = false;
}
function nearBottom() {
  const el = feed.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 65;
}
const timeline = roomTimeline();
const visibleMessages = ref<Snapshot["messages"]>([]);
let revealTimer: ReturnType<typeof setTimeout> | undefined;
/** 独立推进可见消息，即使期间没有新的 WebSocket 消息也能按时显示下一阶段。 */
function reveal() {
  clearTimeout(revealTimer);
  const { visible, delay } = timeline(
    snapshot.value?.messages ?? [],
    Date.now() + clock.offset,
  );
  if (delay) revealTimer = setTimeout(reveal, delay);
  const follow = nearBottom(),
    changed = visible.some(
      (m) => !visibleMessages.value.some((old) => old.id === m.id),
    );
  visibleMessages.value = visible;
  if (follow) void nextTick(bottom);
  else if (changed) unread.value = true;
}
/** 当前玩法切到聊天版时同步已有快照，展示时序独立于音频和下单时钟。 */
onMounted(() => {
  timer = setInterval(() => (current.value = Date.now()), 500);
  watch(
    snapshot,
    (next) => {
      if (!next) return;
      current.value = Date.now();
      reveal();
    },
    { immediate: true },
  );
});
onUnmounted(() => {
  clearInterval(timer);
  clearTimeout(revealTimer);
});
</script>
<template>
  <section class="game-room" aria-label="彩种群聊">
    <div class="room-info">
      <span class="period" v-if="snapshot?.period"
        >{{ snapshot.period }}期</span
      >
      <template v-if="snapshot?.period && snapshot.draw && snapshot.closes">
        <span
          class="room-phase"
          role="status"
          v-if="snapshot.phase !== '已开盘'"
          >{{ snapshot.phase }}
          <b v-if="snapshot.phase === '新一期准备'">{{
            countdown(snapshot.deadline)
          }}</b></span
        >
        <span v-else class="room-phase"
          >距封盘 <b class="closing">{{ countdown(snapshot.closes) }}</b></span
        >
        <span class="draw-clock"
          >开奖 <b>{{ countdown(snapshot.draw) }}</b></span
        >
      </template>
      <span class="room-phase" v-else role="status"
        >{{ snapshot?.phase }} {{ countdown(snapshot?.deadline) }}</span
      >
    </div>
    <div v-show="!pc || (!board && !expanded)" class="room-area">
      <main
        class="mb-chat"
        ref="feed"
        @scroll="nearBottom() && (unread = false)"
        role="log"
        aria-label="系统播报与下注动态"
      >
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="snapshot && !snapshot.messages.length && !error" class="empty">
          暂无消息
        </p>
        <article
          v-for="m in visibleMessages"
          :key="m.id"
          class="mb-chat-message"
        >
          <AvatarSprite v-if="m.type === 'bet'" :index="m.avatar ?? 0" />
          <span v-else class="face bot"><Bot :size="28" /></span>
          <div>
            <header>
              <strong :class="{ robot: m.type !== 'bet' }"
                >{{ m.name || "机器人"
                }}{{
                  m.key && m.key === snapshot?.self ? "（我）" : ""
                }}</strong
              >
              {{ time(m.shownAt ?? m.at) }} · 第{{ m.period }}期
            </header>
            <div v-if="m.nums" class="mb-draw-bubble">
              <strong
                >开奖结果 <small>{{ time(m.at) }}</small></strong
              >
              <span>{{ game }}<br />第{{ m.period }}期</span>
              <div class="mb-result-equation">
                <template v-for="(n, i) in m.nums" :key="i"
                  ><span v-if="i">+</span
                  ><b
                    :class="['mb-ball-red', 'mb-ball-green', 'mb-ball-blue'][i]"
                    >{{ n }}</b
                  ></template
                ><span>=</span
                ><b class="mb-sum-ball">{{
                  m.nums.reduce((a, b) => a + b, 0)
                }}</b>
              </div>
            </div>
            <p v-else-if="m.type === 'bet'">
              {{ m.label }}={{ Number(m.cents) / 100 }}
              <span class="stake">({{ Number(m.cents) / 100 }}米)</span>
            </p>
            <p v-else :class="{ robot: m.type === 'stop' }">{{ m.label }}</p>
          </div>
        </article>
      </main>
      <div
        v-if="snapshot?.period && drawSeconds !== null"
        class="counter"
        role="timer"
        :aria-label="`第${snapshot.period}期开奖倒计时 ${drawSeconds} 秒`"
      >
        <b :class="{ long: drawSeconds >= 1000 }">{{ drawSeconds }}</b>
        倒计时/秒<br />第..{{ String(snapshot.period).slice(-3) }}期
      </div>
      <button
        class="mb-click-tab"
        @click="pc ? changeView(true) : emit('board')"
      >
        <ChevronRight :size="16" />点击版
      </button>
      <button class="newest" v-if="unread" @click="bottom">查看最新 ↓</button>
    </div>
    <PcOrders
      v-if="pc"
      :board="board"
      :period="String(snapshot?.period ?? '')"
      :open="canOrder"
      @expand="expanded = $event"
      @back="changeView(false)"
      @presets="emit('presets')"
      @notice="emit('notice', $event)"
    />
    <div v-else class="mb-chat-composer">
      <button
        class="mb-send"
        style="margin-left: auto"
        @click="$router.push('/rules')"
      >
        规则
      </button>
    </div>
  </section>
</template>
<style scoped>
.game-room {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  background: white;
  color: #303040;
  font:
    14px Arial,
    "Microsoft YaHei",
    sans-serif;
}
.period {
  color: #306cac;
  font-size: 13px;
}
.draw-clock,
.room-phase {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.draw-clock b {
  color: #13934a;
}
.closing {
  color: #de472b;
}
.room-phase {
  margin-left: auto;
  color: #356da8;
  font-variant-numeric: tabular-nums;
}
.room-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 8px 9px;
  font-size: 12px;
  color: #475471;
  background: #fff;
  border-top: 1px solid #ebedf3;
}
.newest {
  background: white;
  border: 1px solid #d2e1ef;
  border-radius: 16px;
  padding: 4px 9px;
  color: #356da8;
}
.room-area {
  position: relative;
  min-height: 0;
  flex: 1;
  display: flex;
}
.mb-chat {
  min-width: 0;
  background-color: #dfdcf4;
  padding: 4px 6px 16px;
  overflow-anchor: auto;
}
.mb-chat-message {
  max-width: calc(100% - 66px);
  margin: 7px 0;
  gap: 8px;
}
.face {
  width: 40px;
  height: 40px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 26px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px #fff8;
}
.face.bot {
  background: white;
  color: #439c32;
}
.mb-chat-message header {
  font-size: 11px;
  color: #565366;
  line-height: 1.5;
}
.mb-chat-message header strong {
  font-size: 13px;
  color: #332f45;
  font-weight: 500;
}
.mb-chat-message .robot {
  color: #d01919;
}
.mb-chat-message p,
.mb-draw-bubble {
  position: relative;
  margin: 2px 0 0;
  background: white;
  width: fit-content;
  min-width: 145px;
  padding: 5px 10px;
  line-height: 1.4;
  border-radius: 7px;
  font-size: 15px;
}
.mb-chat-message p:before,
.mb-draw-bubble:before {
  content: "";
  position: absolute;
  top: 8px;
  left: -6px;
  border: 6px solid transparent;
  border-left: 0;
  border-right-color: white;
}
.mb-draw-bubble {
  padding: 10px;
  min-width: 166px;
}
.mb-draw-bubble .mb-sum-ball {
  background: #f34853;
  border-color: #f34853;
}
.stake {
  color: #534bd0;
}
.counter {
  position: absolute;
  top: clamp(8px, 9%, 40px);
  right: 7px;
  width: 66px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: #f00;
  pointer-events: none;
  font-size: 12px;
  line-height: 1.2;
}
.counter b {
  display: block;
  font-size: 26px;
  line-height: 1.1;
}
.counter b.long {
  font-size: 19px;
}
.mb-click-tab {
  position: absolute;
  top: 46%;
  display: flex;
  align-items: center;
  background: #515069ab;
  letter-spacing: 2px;
  font-size: 15px;
}
.newest {
  position: absolute;
  bottom: 10px;
  right: 12px;
}
</style>
