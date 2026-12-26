<script setup lang="ts">
/** 在当前页面逐条查看已发布广告。每次重新打开从最新一条开始。 */
import { computed, onMounted, onUnmounted, ref } from "vue";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import { api } from "../session";
import RuleText from "./RuleText.vue";

interface RewardPage {
  page: number;
  total: number;
  item: { id: string; title: string; body: string } | null;
}
const data = ref<RewardPage>();
const loading = ref(false);
const error = ref("");
const controller = new AbortController();
let requested = 1;
// 标题与正文共用同一页响应，避免翻页后仍显示上一条广告的标题。
defineExpose({
  title: computed(() => (error.value ? "" : data.value?.item?.title)),
});

/** 防止连续点击跳页。请求失败保留重试目标，关闭时取消进行中的请求。 */
async function load(page: number) {
  if (loading.value) return;
  requested = page;
  loading.value = true;
  error.value = "";
  try {
    data.value = await api<RewardPage>(
      "rewards",
      "member",
      { page },
      controller.signal,
    );
  } catch (e) {
    if (!controller.signal.aborted) error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => load(1));
onUnmounted(() => controller.abort());
</script>

<template>
  <div
    class="modal-body reward-body"
    :key="data?.item?.id"
    aria-live="polite"
    :aria-busy="loading"
  >
    <div v-if="error" class="reward-state" role="alert">
      <p>{{ error }}</p>
      <button class="primary" @click="load(requested)">重试</button>
    </div>
    <article v-else-if="data?.item">
      <RuleText :value="data.item.body" allow-images />
    </article>
    <p v-else class="reward-state">{{ loading ? "加载中…" : "暂无奖励" }}</p>
  </div>
  <nav v-if="data && data.total > 1" class="reward-pages" aria-label="奖励翻页">
    <button
      aria-label="上一条"
      :disabled="loading || data.page <= 1"
      @click="load(data.page - 1)"
    >
      <ChevronLeft :size="20" aria-hidden="true" />
    </button>
    <span>{{ data.page }} / {{ data.total }}</span>
    <button
      aria-label="下一条"
      :disabled="loading || data.page >= data.total"
      @click="load(data.page + 1)"
    >
      <ChevronRight :size="20" aria-hidden="true" />
    </button>
  </nav>
</template>

<style scoped>
.reward-body {
  padding: 0;
  min-height: 0;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}
/* 仅广告正文贴边，清除共用富文本段落占位和行内图片的基线空隙。 */
.reward-body article,
.reward-body article :deep(*) {
  margin: 0;
  padding: 0;
  min-height: 0;
}
.reward-body article :deep(.formatted) {
  white-space: normal;
}
.reward-body article :deep(img) {
  display: block;
}
/* 图片以块级方式紧贴上下内容，水平位置跟随所在段落。 */
.reward-body article :deep([style*="text-align:center"] img) {
  margin-inline: auto;
}
.reward-body article :deep([style*="text-align:right"] img) {
  margin-left: auto;
}
.reward-body article :deep(li) {
  list-style-position: inside;
}
.reward-body article :deep(li > p:first-child:not([style])) {
  display: inline;
}
.reward-state {
  text-align: center;
  padding: 16px 0;
}
.reward-pages {
  border-top: 1px solid #eee;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.reward-pages button {
  display: grid;
  place-items: center;
  width: 48px;
  height: 36px;
  padding: 0;
  color: #b42110;
  outline-offset: -3px;
}
.reward-pages button:disabled {
  color: #999;
}
.reward-pages button:enabled:active {
  background: #f7f7fa;
}
</style>
