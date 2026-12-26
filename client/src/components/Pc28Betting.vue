<script setup lang="ts">
/** PC28 将定位按球位拆分，提交时仍使用原始标签。 */
import ChatBetGrid from "./ChatBetGrid.vue";
import type { PickerProps, PickerEvents } from "./picker";
import { computed } from "vue";
const props = defineProps<PickerProps>();
const emit = defineEmits<PickerEvents>();
const group = defineModel<string>("group", { required: true });
const options = computed(() =>
  props.rates.map((rate) => {
    if (rate.play !== "定位") return rate;
    const [play, choice] = rate.choice.split(" ");
    return { ...rate, play, choice };
  }),
);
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
