<script setup lang="ts">
/** 加拿大28(3D) 独立选号页，按本彩种的报价顺序展示分组。 */
import ChatBetGrid from "./ChatBetGrid.vue";
import type { PickerProps, PickerEvents } from "./picker";

const props = defineProps<PickerProps>();
const emit = defineEmits<PickerEvents>();
const group = defineModel<string>("group", { required: true });
</script>
<template>
  <ChatBetGrid
    v-model:group="group"
    :rates="props.rates"
    :loading="loading"
    :selected="selected"
    @close="emit('close')"
    @pick="emit('pick', $event)"
  />
</template>
