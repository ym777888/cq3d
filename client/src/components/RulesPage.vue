<script setup lang="ts">
/** 按会员排序展示已启用彩种的规则，规则正文沿用后台富文本过滤。 */
import { computed, ref, watch } from "vue";
import RuleText from "./RuleText.vue";
import { availableGames, store } from "../store";

const props = defineProps<{
  game: string;
  mobile?: boolean;
  fixedGame?: boolean;
}>();
const game = ref(props.game);
// 彩种停用后同步切换正文，全部停用时清空选择。
watch(
  availableGames,
  (games) => {
    if (!props.fixedGame && !games.includes(game.value))
      game.value = games[0] ?? "";
  },
  { immediate: true },
);
const selected = computed(() =>
  store.games.find((g) => g.title === game.value),
);
</script>

<template>
  <section class="game-rules" :class="{ panel: !mobile, mobile }">
    <div v-if="!mobile" class="reference-page-title">游戏规则</div>
    <label v-if="game && !fixedGame" class="game-picker">
      游戏
      <select v-model="game" aria-label="选择游戏">
        <option v-for="g in availableGames" :key="g" :value="g">
          {{ g }}
        </option>
      </select>
    </label>
    <article class="basic-rules">
      <template v-if="selected?.calculationRules">
        <h3 v-if="selected.bettingRules">游戏计算规则</h3>
        <RuleText :value="selected.calculationRules" />
      </template>
      <template v-if="selected?.bettingRules">
        <h3 v-if="selected.calculationRules">投注规则</h3>
        <RuleText :value="selected.bettingRules" />
      </template>
      <p
        v-if="!selected?.calculationRules && !selected?.bettingRules"
        class="empty"
      >
        {{ game ? "暂无说明" : "暂无已启用彩种" }}
      </p>
    </article>
  </section>
</template>

<style scoped>
.game-rules {
  background: white;
  --accent: #2b61ac;
}
.game-rules.mobile {
  --accent: #b42110;
  font-size: 15px;
}
.game-picker {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  margin: 0;
  font-size: inherit;
  border-bottom: 1px solid #eee;
}
.game-picker select {
  color: #333;
  font-size: 16px;
  width: min(240px, 75%);
  padding: 8px;
  border-radius: 5px;
  border: 1px solid #ddd;
}
.mobile .game-picker select {
  flex: 1;
  width: auto;
  text-align: right;
  border: 0;
  padding-right: 0;
  color: var(--accent);
}
.basic-rules {
  padding: 16px;
  color: #444;
  line-height: 1.75;
}
.basic-rules h3 {
  font-size: 1em;
  margin: 14px 0 4px;
}
.basic-rules h3:first-child {
  margin-top: 0;
}
.basic-rules p {
  margin: 0;
}
.empty {
  color: #888;
}
</style>
