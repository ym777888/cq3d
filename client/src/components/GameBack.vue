<script setup lang="ts">
/** 两端共用游戏退出入口，离开路由时由房间组件清理订阅。 */
import { ArrowLeft } from "lucide-vue-next";
import { useRouter } from "vue-router";

const router = useRouter();

/** 返回站内来源页，避免在玩法之间反复后退或离开本站。 */
function closeGame() {
  const previous = router.options.history.state.back;
  if (
    typeof previous === "string" &&
    /^\/(home|mobile|profile|orders|settled|results|reports|rules|announcements)(?:[/?#]|$)/.test(
      previous,
    )
  ) {
    router.back();
    return;
  }
  // 独立打开的游戏窗口可直接关闭。浏览器拒绝关闭时仍能返回大厅。
  if (window.opener && !previous) window.close();
  if (!window.closed) void router.replace("/home");
}
</script>

<template>
  <button
    type="button"
    class="game-back"
    aria-label="返回并关闭游戏页面"
    title="返回"
    @click="closeGame"
  >
    <ArrowLeft :size="23" aria-hidden="true" />
  </button>
</template>

<style scoped>
.game-back {
  color: inherit;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
}
.game-back:active {
  background: #ffffff20;
}
</style>
