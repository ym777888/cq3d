<script setup lang="ts">
/** 每个彩种独立的房间。下单与展示分离，受理后由服务器推送。 */
import {
  computed,
  ref,
  shallowRef,
  onMounted,
  onUnmounted,
  nextTick,
  watch,
} from "vue";
import { Bot } from "lucide-vue-next";
import { useGameFeed } from "../game-feed";
import {
  activeWinner,
  winnerRotation,
  roomTimeline,
  roomCountdown,
  type Snapshot,
} from "../live-room";
import { clock } from "../store";

import PcOrders from "./PcOrders.vue";
import AvatarSprite from "./AvatarSprite.vue";

const props = defineProps<{ game: string; initialBoard?: boolean }>();
const emit = defineEmits<{
  presets: [];
  notice: [text: string];
}>();

const pc = computed(() => props.game === "加拿大PC28");
const board = ref(pc.value && !!props.initialBoard);
const canOrder = computed(
  () =>
    !!snapshot.value?.period &&
    snapshot.value.phase === "已开盘" &&
    !!snapshot.value.closes &&
    current.value + clock.offset < snapshot.value.closes &&
    !error.value,
);
/** 从直达的 PC28 选号页返回聊天时滚动到最新消息。 */
function returnToChat() {
  board.value = false;
  void nextTick(bottom);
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
  return roomCountdown(secondsLeft(end));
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
const rotate = winnerRotation();
const rotation = shallowRef<ReturnType<typeof rotate>>();
const winner = computed(() =>
  activeWinner(rotation.value, current.value + clock.offset),
);
const visibleMessages = shallowRef<Snapshot["messages"]>([]);
let revealTimer: ReturnType<typeof setTimeout> | undefined;
/** 独立推进可见消息，即使期间没有新的 WebSocket 消息也能按时显示下一阶段。 */
function reveal() {
  clearTimeout(revealTimer);
  const { visible, delay } = timeline(
    snapshot.value?.messages ?? [],
    Date.now() + clock.offset,
  );
  if (delay) revealTimer = setTimeout(reveal, delay);
  // 仅在用户向上翻阅时比较消息编号，避免每次推送都做两层遍历。
  const follow = nearBottom();
  if (!follow && !unread.value) {
    const previous = new Set(visibleMessages.value.map((m) => m.id));
    unread.value = visible.some((m) => !previous.has(m.id));
  }
  visibleMessages.value = visible;
  rotation.value = rotate(
    props.game,
    snapshot.value?.awards,
    visible,
    Date.now() + clock.offset,
  );
  if (follow) void nextTick(bottom);
}
/** 当前玩法切到聊天版时同步已有快照，展示时序独立于音频和下单时钟。 */
onMounted(() => {
  timer = setInterval(() => (current.value = Date.now()), 500);
  watch(
    snapshot,
    (next) => {
      if (!next) {
        clearTimeout(revealTimer);
        visibleMessages.value = [];
        rotation.value = undefined;
        unread.value = false;
        return;
      }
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
    <div
      v-show="!board"
      class="room-area"
      :class="{
        'long-clock': (drawSeconds ?? 0) >= 3600,
        'minute-clock':
          drawSeconds !== null && drawSeconds > 60 && drawSeconds < 3600,
      }"
    >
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
          <span v-if="m.type === 'bet'" class="member-face">
            <AvatarSprite :index="m.avatar ?? 0" />
            <img
              v-if="m.generated"
              class="test-badge"
              src="../assets/flask.png?no-inline"
              width="13"
              height="13"
              alt="系统生成的测试动态"
              title="系统生成的测试动态"
            />
          </span>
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
              <div
                class="mb-result-equation"
                :class="{ 'five-balls': m.nums.length === 5 }"
              >
                <template v-for="(n, i) in m.nums" :key="i"
                  ><span v-if="i">+</span
                  ><b
                    :class="
                      ['mb-ball-red', 'mb-ball-green', 'mb-ball-blue'][i % 3]
                    "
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
      <Transition name="winner-fade" mode="out-in" appear>
        <div
          v-if="winner && !error"
          :key="rotation?.rows.indexOf(winner)"
          class="winner-bubble"
          role="status"
        >
          恭喜 <strong>{{ winner.name }}</strong> 中奖
          <strong>{{ winner.prize }}</strong>
          <img
            v-if="winner.simulated"
            src="../assets/flask.png?no-inline"
            width="13"
            height="13"
            alt="模拟中奖"
            title="模拟中奖"
          />
        </div>
      </Transition>
      <div
        v-if="snapshot?.period && drawSeconds !== null"
        class="counter"
        role="timer"
        :aria-label="`第${snapshot.period}期开奖倒计时 ${drawSeconds} 秒`"
      >
        <b>{{ roomCountdown(drawSeconds, true) }}</b>
        {{ drawSeconds > 60 ? "倒计时" : "倒计时/秒" }}<br />第..{{
          String(snapshot.period).slice(-3)
        }}期
      </div>
      <button class="newest" v-if="unread" @click="bottom">查看最新 ↓</button>
    </div>
    <PcOrders
      :game="game"
      :board="board"
      :period="String(snapshot?.period ?? '')"
      :open="canOrder"
      @back="returnToChat"
      @presets="emit('presets')"
      @notice="emit('notice', $event)"
    />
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
  color: #b42110;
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
  color: #b42110;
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
.room-area.minute-clock {
  --counter-width: 76px;
}
.room-area.long-clock {
  --counter-width: 92px;
}
.room-area {
  --counter-width: 66px;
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
  max-width: calc(100% - var(--counter-width));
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
.member-face {
  position: relative;
  flex: none;
  align-self: flex-start;
}
.test-badge {
  position: absolute;
  right: 0;
  bottom: 1px;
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
/* 脱离滚动消息流，避免新气泡改变聊天位置或挡住倒计时。 */
.winner-bubble {
  position: absolute;
  top: 5px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1;
  width: max-content;
  max-width: calc(100% - 12px);
  box-sizing: border-box;
  padding: 4px 14px;
  border: 1px solid #ffd88e;
  border-radius: 18px;
  background: linear-gradient(100deg, #b51c0c, #d63b18);
  box-shadow: 0 2px 6px #80170630;
  color: white;
  font-size: 13px;
  line-height: 18px;
  text-align: center;
  pointer-events: none;
}
@media (prefers-reduced-motion: no-preference) {
  .winner-fade-enter-active,
  .winner-fade-leave-active {
    transition: opacity 180ms ease-in-out;
  }
  .winner-fade-enter-from,
  .winner-fade-leave-to {
    opacity: 0;
  }
}
.winner-bubble strong {
  color: #fff2aa;
  font-variant-numeric: tabular-nums;
}
.winner-bubble img {
  pointer-events: auto;
  vertical-align: -2px;
  margin-left: 3px;
}
.winner-bubble + .counter {
  top: 40px;
}
.counter {
  position: absolute;
  top: clamp(8px, 9%, 40px);
  right: 7px;
  width: var(--counter-width);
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
.minute-clock .counter b {
  font-size: 24px;
}
.long-clock .counter b {
  white-space: nowrap;
  font-size: 18px;
}
.newest {
  position: absolute;
  bottom: 10px;
  right: 12px;
}
</style>
