<script setup lang="ts">
/** 五球按球位、斗牛、梭哈、前三、中三、后三和总和龙虎展示。未开放项保留位置。 */
import ChatBetGrid from "./ChatBetGrid.vue";
import type { PickerProps, PickerEvents } from "./picker";
import { computed } from "vue";
const props = defineProps<PickerProps>();
const emit = defineEmits<PickerEvents>();
const group = defineModel<string>("group", { required: true });
// 显示名称独立于后台玩法键，切换分组时仍用原标签累计注数和报价。
const order = [
  "第一球",
  "第二球",
  "第三球",
  "第四球",
  "第五球",
  "前三",
  "中三",
  "后三",
  "总和/龙虎",
  "斗牛",
  "梭哈",
];
const options = computed(() => {
  const prices = new Map(props.rates.map((v) => [v.label, v]));
  const catalog = props.catalog?.length ? props.catalog : props.rates;
  if (!catalog.length) return [];
  return order.flatMap((play) => {
    const rows = catalog.filter((v) => v.play === play);
    if (play === "斗牛")
      rows.sort(
        (a, b) => Number(b.choice === "没牛") - Number(a.choice === "没牛"),
      );
    if (play === "总和/龙虎") {
      const sequence = [
        "总和大",
        "总和小",
        "总和单",
        "总和双",
        "虎",
        "龙",
        "和",
      ];
      rows.sort(
        (a, b) => sequence.indexOf(a.choice) - sequence.indexOf(b.choice),
      );
    }
    return rows.map((v) => ({
      ...v,
      odds: prices.get(v.label)?.odds,
      play: ["前三", "中三", "后三"].includes(play) ? play + "球" : play,
    }));
  });
});
</script>
<template>
  <ChatBetGrid
    v-model:group="group"
    :rates="options"
    :loading="loading"
    :selected="selected"
    @close="emit('close')"
    @pick="emit('pick', $event)"
  />
</template>
