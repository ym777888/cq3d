<script setup lang="ts">
/** 共用两栏选号视图，布局和标签由各彩种页面传入。 */
import { computed } from "vue";
import { X } from "lucide-vue-next";
import type { PickerProps, PickerEvents } from "./picker";
const props = defineProps<PickerProps>();
const emit = defineEmits<PickerEvents>();
const group = defineModel<string>("group", { required: true });
const groups = computed(() => {
  const map = new Map<
    string,
    { label: string; title: string; odds: string; available: boolean }[]
  >();
  for (const rate of props.rates) {
    if (!map.has(rate.play)) map.set(rate.play, []);
    const value = rate.odds ?? rate.displayOdds;
    map.get(rate.play)!.push({
      label: rate.label,
      title: rate.choice,
      odds: value ? String(Number(value)) : "",
      available: !!rate.odds,
    });
  }
  return map;
});
const active = computed(() =>
  groups.value.has(group.value) ? group.value : [...groups.value.keys()][0],
);
</script>
<template>
  <nav aria-label="玩法分组">
    <button
      v-for="name in groups.keys()"
      :key="name"
      :aria-pressed="active === name"
      @click="group = name"
    >
      {{ name }}
    </button>
  </nav>
  <div class="choices">
    <header>
      {{ active || "选择玩法"
      }}<button aria-label="关闭" @click="emit('close')">
        <X :size="18" />
      </button>
    </header>
    <div class="cells" :key="active">
      <button
        v-for="v in groups.get(active)"
        :key="v.label"
        :aria-label="v.label + ' 赔率 ' + (v.odds || '未开放')"
        :aria-pressed="selected.includes(v.label)"
        :disabled="loading || !v.available"
        @click="emit('pick', v.label)"
      >
        <span :class="{ digit: /^\d+$/.test(v.title) }">{{ v.title }}</span>{{
          v.odds || "—"
        }}
      </button>
    </div>
  </div>
</template>
<style scoped>
button {
  font: inherit;
  color: inherit;
  background: white;
  border: none;
  min-width: 0;
  padding: 0;
  cursor: pointer;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
nav,
.cells {
  overflow: auto;
  overscroll-behavior: contain;
}
nav {
  border-right: var(--line);
}
nav button,
header,
.cells button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 52px;
  border-bottom: var(--line);
}
nav button[aria-pressed="true"] {
  color: #df2006;
  box-shadow: inset 2px 0 #df2006;
}
.choices {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
header {
  position: relative;
  flex: none;
}
header button {
  position: absolute;
  right: 0;
  width: 38px;
  height: 38px;
  color: #777;
}
.cells {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  font-size: clamp(13px, 3.75vw, 16px);
}
.cells button {
  border-right: var(--line);
  justify-content: flex-start;
  padding: 2px;
  gap: 4px;
  flex-wrap: wrap;
  align-content: center;
  overflow-wrap: anywhere;
}
.digit {
  display: grid;
  place-items: center;
  background: #409eff;
  color: white;
  border-radius: 50%;
  width: 26px;
  height: 26px;
}
.cells button[aria-pressed="true"] {
  background: #fff1df;
  color: #bd1700;
  box-shadow: inset 0 0 0 1px #df320b;
}
.cells button[aria-pressed="true"] .digit {
  background: #df320b;
}
</style>
