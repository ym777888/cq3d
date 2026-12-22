<script setup lang="ts">
/** 四个一级页面使用同一导航。游戏房间保留底部投注操作区。 */
import { useRoute, useRouter } from "vue-router";
import { Headset, ShoppingCart, Trophy, UserRound } from "lucide-vue-next";
const route = useRoute(),
  router = useRouter();
const tabs = [
  { name: "购彩", icon: ShoppingCart, path: "/home" },
  { name: "开奖", icon: Trophy, path: "/results" },
  { name: "客服", icon: Headset, path: "/mobile/service" },
  { name: "我的", icon: UserRound, path: "/mobile/profile" },
];
</script>
<template>
  <nav class="mobile-tabs" aria-label="底部导航">
    <button
      v-for="tab in tabs"
      :key="tab.path"
      :aria-current="route.path === tab.path ? 'page' : undefined"
      @click="
        (route.path !== tab.path ||
          (tab.path === '/results' && route.query.game)) &&
        router.push({
          path: tab.path,
          query: tab.path === '/results' ? { layout: 'mobile' } : {},
        })
      "
    >
      <component
        :is="tab.icon"
        aria-hidden="true"
        :fill="tab.name === '客服' ? 'none' : 'currentColor'"
        :stroke-width="1.6"
      />
      {{ tab.name }}
    </button>
  </nav>
</template>
<style scoped>
.mobile-tabs {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  z-index: 29;
  width: min(100%, var(--mobile-max));
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border-top: 1px solid #ddd;
  background: #f7f7fa;
  padding-bottom: env(safe-area-inset-bottom);
}
.mobile-tabs button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  height: var(--tab-height);
  font-size: clamp(12px, 3.6vw, 16px);
  color: #999;
}
.mobile-tabs svg {
  width: clamp(20px, 6vw, 28px);
  height: clamp(20px, 6vw, 28px);
}
.mobile-tabs button[aria-current],
.mobile-tabs button:active {
  color: #bd1b09;
}
</style>
