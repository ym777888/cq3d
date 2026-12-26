<script setup lang="ts">
/** 一级页面共用底部导航。奖励只打开弹窗，不改变当前页面和选中项。 */
import { useRoute, useRouter } from "vue-router";
import {
  Gift,
  Headset,
  ShoppingCart,
  Trophy,
  UserRound,
} from "lucide-vue-next";
const emit = defineEmits<{ rewards: [] }>();
const route = useRoute(),
  router = useRouter();
const tabs = [
  { name: "购彩", icon: ShoppingCart, path: "/home" },
  { name: "开奖", icon: Trophy, path: "/results" },
  { name: "奖励", icon: Gift, path: null },
  { name: "客服", icon: Headset, path: "/mobile/service" },
  { name: "我的", icon: UserRound, path: "/mobile/profile" },
];
/** 保留开奖历史返回总览的行为，奖励弹窗交给全局弹窗容器处理。 */
function select(path: string | null) {
  if (path === null) return emit("rewards");
  if (route.path !== path || (path === "/results" && route.query.game))
    void router.push({
      path,
      query: path === "/results" ? { layout: "mobile" } : {},
    });
}
</script>
<template>
  <nav class="mobile-tabs" aria-label="底部导航">
    <button
      v-for="tab in tabs"
      :key="tab.name"
      :aria-haspopup="tab.path === null ? 'dialog' : undefined"
      :aria-current="route.path === tab.path ? 'page' : undefined"
      @click="select(tab.path)"
    >
      <component
        :is="tab.icon"
        aria-hidden="true"
        :fill="
          tab.name === '客服' || tab.name === '奖励' ? 'none' : 'currentColor'
        "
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
  grid-template-columns: repeat(5, 1fr);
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
