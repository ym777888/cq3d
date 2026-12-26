<script setup lang="ts">
/** 就地查看当前房间规则，关闭后保留聊天位置和未提交的选择。 */
import { ref } from "vue";
import { X } from "lucide-vue-next";
import RulesPage from "./RulesPage.vue";

defineProps<{ game: string }>();
const dialog = ref<HTMLDialogElement>();
const visible = ref(false);

/** 按需挂载规则正文，长文每次打开从顶部开始。 */
function open() {
  visible.value = true;
  dialog.value?.showModal();
}
</script>

<template>
  <button class="room-rules" aria-haspopup="dialog" @click="open">规则</button>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="rules-dialog"
      aria-labelledby="room-rules-title"
      @click.self="dialog?.close()"
      @close="visible = false"
    >
      <section v-if="visible">
        <header>
          <strong id="room-rules-title">{{ game }} · 游戏规则</strong>
          <button aria-label="关闭规则" autofocus @click="dialog?.close()">
            <X :size="20" />
          </button>
        </header>
        <div class="rules-content" tabindex="0">
          <RulesPage :game="game" mobile fixed-game />
        </div>
      </section>
    </dialog>
  </Teleport>
</template>

<style scoped>
button.room-rules {
  flex: none;
  color: white;
  font-size: 14px;
  background: transparent;
  border: none;
  padding: 0 6px;
  min-height: 44px;
  cursor: pointer;
}
.rules-dialog {
  margin: auto;
  width: min(92vw, 560px);
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: white;
}
.rules-dialog::backdrop {
  background: #0007;
}
section {
  display: flex;
  flex-direction: column;
  max-height: 80dvh;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: linear-gradient(100deg, #bc1908, #920f03);
  color: white;
  padding-left: 16px;
  font-size: 16px;
}
header button {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  background: none;
  color: inherit;
  border: 0;
  cursor: pointer;
}
.rules-content {
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
</style>
