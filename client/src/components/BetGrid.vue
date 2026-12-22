<script setup lang="ts">
/** 参考站的号码／赔率／金额三格单元，选择与输入共用同一编号。 */
import { computed } from "vue";
export interface BetOption {
  key: string;
  label: string;
  odds: string;
}
const props = defineProps<{
  title: string;
  items: BetOption[];
  selected: string[];
  amounts: Record<string, number>;
  columns?: number;
}>();
const emit = defineEmits<{
  toggle: [key: string];
  amount: [key: string, value: number | undefined];
}>();
const style = computed(() => ({ "--bet-columns": String(props.columns || 5) }));
/** 空输入撤回局部金额，其余值交由统一下单校验拒绝非法金额。 */
function input(key: string, event: Event) {
  const value = (event.target as HTMLInputElement).value;
  emit("amount", key, value === "" ? undefined : Number(value));
}
</script>
<template>
  <section class="reference-bet-group">
    <h3>{{ title }}</h3>
    <div class="reference-bet-grid" :style="style">
      <div
        v-for="item in items"
        :key="item.key"
        class="reference-bet-cell"
        :class="{ chosen: selected.includes(item.key) }"
      >
        <button
          :aria-pressed="selected.includes(item.key)"
          @click="emit('toggle', item.key)"
        >
          {{ item.label }}</button
        ><strong>{{ item.odds }}</strong
        ><span
          ><input
            type="number"
            min="1"
            step="0.01"
            :value="amounts[item.key] ?? ''"
            :aria-label="item.label + '金额'"
            @input="input(item.key, $event)"
        /></span>
      </div>
    </div>
  </section>
</template>
