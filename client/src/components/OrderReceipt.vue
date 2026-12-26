<script setup lang="ts">
/** 普通订单详情及聊天室下钻共用同一份小票和复制行为。 */
import { Copy } from "lucide-vue-next";
import { orderOdds, type Order } from "../store";
defineProps<{ detail: Order }>();
const emit = defineEmits<{ notice: [message: string] }>();
const money = (n: number) =>
  n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
/** 复制本地小票文本并反馈剪贴板权限失败。 */
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    emit("notice", "已复制小票");
  } catch {
    emit("notice", "浏览器未允许剪贴板操作");
  }
}
</script>
<template>
  <dl class="detail-list">
    <div
      v-for="(v, k) in {
        主单号: 'M' + (detail.batch || detail.id).slice(0, 10),
        详单号: detail.id,
        完成时间: detail.finished || '—',
        游戏: detail.game,
        期次: detail.period,
        下注时间: detail.time,
        投注内容: detail.content,
        金额: money(detail.amount),
        下注赔率: orderOdds(detail),
        状态: detail.status,
        中额: money(detail.prize),
        标签: detail.tag || '—',
      }"
    >
      <dt>{{ k }}</dt>
      <dd>{{ v }}</dd>
    </div>
  </dl>
  <button
    class="secondary wide"
    @click="
      copy(
        `${detail.id}\n${detail.game} ${detail.content}\n金额 ${detail.amount.toFixed(2)}\n下注赔率 ${orderOdds(detail)}`,
      )
    "
  >
    <Copy :size="16" />复制小票
  </button>
</template>
