<script setup lang="ts">
/** 展示已启用彩种最新开奖或手机端单彩种最近 50 期。父页面按彩种重建组件，隔离在途请求。 */
import { computed, ref, onMounted, onUnmounted } from "vue";
import { ChevronRight } from "lucide-vue-next";
import { useRouter } from "vue-router";
import { availableGames, store } from "../store";
import { api } from "../session";

const props = defineProps<{ mobile?: boolean; game?: string }>();
const router = useRouter();
const draws = ref<typeof store.draws | null>(null),
  failed = ref(false);
const badges: Record<string, [string, string, string]> = {
  加拿大PC28: ["加拿大", "PC28", "#b21e19"],
  "加拿大28(3D)": ["加拿大", "28", "#e9700a"],
  "宾果28(3D)": ["宾果", "28", "#416ac9"],
  福彩3D: ["福彩", "3D", "#d83168"],
  重庆时时彩: ["重庆", "时时彩", "#bd1800"],
  体彩排列3: ["体彩", "排列3", "#148977"],
};
const latest = computed(() =>
  availableGames.value.map((game) => ({
    game,
    badge: badges[game] ?? ["开奖", "彩", "#aa2014"],
    draw: (draws.value ?? store.draws).find((d) => d.game === game),
  })),
);
const recentLimit = 50;
// 初次加载沿用账户快照，兼容仍返回完整历史的旧服务。
const recent = computed(() =>
  (draws.value ?? store.draws)
    .filter((d) => d.game === props.game)
    .slice(0, recentLimit),
);
let timer: ReturnType<typeof setInterval>,
  loading = false;
/** 页面可见时才刷新，保留上一次成功的结果并明确标记刷新失败。 */
async function refresh() {
  if (document.hidden || loading) return;
  loading = true;
  try {
    draws.value = props.game
      ? await api<typeof store.draws>("drawHistory", "member", {
          game: props.game,
          limit: recentLimit,
        })
      : await api<typeof store.draws>("latestDraws", "member");
    failed.value = false;
  } catch {
    failed.value = true;
  } finally {
    loading = false;
  }
}
onMounted(() => {
  void refresh();
  timer = setInterval(refresh, 15000);
  document.addEventListener("visibilitychange", refresh);
});
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener("visibilitychange", refresh);
});
</script>
<template>
  <section
    class="draw-overview"
    :aria-label="game ? game + '开奖记录' : '各彩种最新开奖'"
  >
    <div v-if="!mobile" class="reference-page-title">开奖结果</div>
    <button v-if="failed" class="retry" @click="refresh">
      开奖数据刷新失败，点击重试
    </button>
    <template v-if="game">
      <div class="recent-heading">
        <strong>{{ game }}</strong><span>最近 {{ recentLimit }} 期</span>
      </div>
      <div v-for="draw in recent" :key="draw.period" class="recent-row">
        <div>
          第{{ draw.period }}期<time>{{ draw.time.replaceAll("/", "-") }}</time>
        </div>
        <span class="digits"
          ><b v-for="(digit, index) in draw.digits" :key="index">{{
            digit
          }}</b></span
        >
      </div>
      <p v-if="!recent.length && !failed" class="recent-empty">
        {{ draws === null ? "正在获取开奖…" : "暂无开奖结果" }}
      </p>
    </template>
    <template v-else>
      <p v-if="!latest.length" class="recent-empty">暂无已启用彩种</p>
      <button
        v-for="{ game, badge, draw } in latest"
        :key="game"
        class="draw-row"
        @click="
          router.push({
            path: '/results',
            query: { game, layout: mobile ? 'mobile' : undefined },
          })
        "
      >
        <span
          class="draw-badge"
          :style="{ '--badge': badge[2] }"
          aria-hidden="true"
          ><small>{{ badge[0] }}</small
          ><b>{{ badge[1] }}</b></span
        >
        <span class="draw-info">
          <span class="draw-heading"
            ><span>{{ game }}</span
            ><time v-if="draw">{{ draw.time.replaceAll("/", "-") }}</time></span
          >
          <template v-if="draw">
            <span>第{{ draw.period }}期</span>
            <span class="digits"
              ><b v-for="(digit, index) in draw.digits" :key="index">{{
                digit
              }}</b></span
            >
          </template>
          <span v-else class="missing">{{
            draws === null
              ? failed
                ? "暂时无法获取"
                : "正在获取开奖…"
              : "暂无开奖结果"
          }}</span>
        </span>
        <ChevronRight class="arrow" :stroke-width="1.3" aria-hidden="true" />
      </button>
    </template>
  </section>
</template>
<style scoped>
.draw-overview {
  background: #fff;
  container-type: inline-size;
}
.draw-overview .draw-row {
  position: relative;
  display: flex;
  align-items: flex-start;
  width: 100%;
  border-bottom: 1px solid #e5e5e5;
  text-align: left;
  padding: min(2.7cqw, 15px);
  gap: min(2.8cqw, 15px);
  font-size: clamp(12px, 3.9cqw, 16px);
  color: #999;
}
.draw-row:hover,
.draw-row:active {
  background: #fafafa;
}
.draw-badge {
  position: relative;
  flex: none;
  display: grid;
  align-content: center;
  justify-items: center;
  width: min(10.6cqw, 50px);
  aspect-ratio: 1;
  border-radius: 50%;
  overflow: hidden;
  background:
    linear-gradient(145deg, #fff6, transparent 56%, #0002), var(--badge);
  color: white;
  font-style: italic;
  line-height: 1.12;
  font-weight: bold;
  font-size: min(3.2cqw, 15px);
}
.draw-badge::after {
  content: "";
  position: absolute;
  inset: 12% -20%;
  border: 1px solid #ffffff70;
  border-radius: 50%;
  transform: rotate(-17deg);
}
.draw-badge small {
  font-size: 0.78em;
}
.draw-info {
  display: grid;
  gap: min(2.6cqw, 12px);
  flex: 1;
  min-width: 0;
  line-height: 1.3;
}
.draw-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  flex-wrap: wrap;
  letter-spacing: -0.025em;
}
.draw-heading > span {
  color: #333;
  font-size: clamp(13px, 4.3cqw, 18px);
}
.digits {
  display: flex;
  gap: min(0.6cqw, 4px);
}
.digits b {
  display: grid;
  place-items: center;
  background: #b90f00;
  color: #fff;
  border-radius: 50%;
  width: clamp(19px, 5.8cqw, 27px);
  aspect-ratio: 1;
  font-size: clamp(12px, 3.7cqw, 17px);
  font-weight: 500;
}
.arrow {
  position: absolute;
  right: min(1.5cqw, 9px);
  top: 50%;
  transform: translateY(-50%);
  width: min(5cqw, 22px);
}
.missing {
  padding-bottom: 3px;
}
.draw-overview .retry {
  width: 100%;
  padding: 10px;
  background: #fff5ec;
  color: #a33;
}
.recent-heading,
.recent-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 4cqw;
  gap: 8px;
  border-bottom: 1px solid #eee;
  font-size: clamp(14px, 4cqw, 16px);
  font-variant-numeric: tabular-nums;
}
.recent-heading {
  background: #f7f7f7;
}
.recent-heading span,
.recent-row time,
.recent-empty {
  color: #777;
  font-size: 13px;
}
.recent-row time {
  display: block;
  margin-top: 4px;
}
.recent-row .digits {
  gap: 5px;
}
.recent-row .digits b {
  width: clamp(24px, 7cqw, 30px);
  font-size: 16px;
}
.recent-empty {
  text-align: center;
  padding: 24px;
}
</style>
