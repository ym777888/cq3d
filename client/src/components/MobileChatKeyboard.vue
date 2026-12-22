<script setup lang="ts">
/** PC28聊天左下入口的本地输入面板；快捷键只编辑草稿，提交仍需公共确认。 */
import { parseRoomOrder } from "../room";
import { computed, ref } from "vue";
import { createGroups } from "../play-options";
const emit = defineEmits<{
  close: [];
  confirm: [items: { content: string; amount: number }[]];
  notice: [text: string];
}>();
const text = ref("");
const groups = createGroups("加拿大PC28", "主势盘");
const sums = computed(() =>
  [...groups[0].items].sort((a, b) => Number(a.label) - Number(b.label)),
);
const options = groups.slice(1).flatMap((g) => g.items);
/** 快捷内容追加到文本末尾，保留多行草稿以便逐行核对。 */
function append(value: string) {
  text.value += value;
}
/** 每行使用“玩法=金额”，任何无效行都会阻止整批创建，避免漏单。 */
function submit() {
  const items = parseRoomOrder(text.value, true);
  if (!items) return emit("notice", "每行请输入“玩法=金额”，金额范围1～100000");
  emit("confirm", items);
  emit("close");
}
</script>
<template>
  <div class="mb-sheet-overlay" @click.self="emit('close')">
    <section
      class="mb-pc-keyboard"
      role="dialog"
      aria-modal="true"
      aria-label="PC28聊天输入面板"
    >
      <header>
        <strong>选号</strong><button @click="emit('close')">关闭</button>
      </header>
      <textarea
        v-model="text"
        aria-label="聊天输入草稿"
        placeholder="每行一注，例如 和值22=65"
      />
      <div class="mb-keyboard-tools">
        <button @click="text = ''">清空</button><span>核对后提交</span>
      </div>
      <div class="mb-keyboard-sums">
        <button v-for="o in sums" :key="o.key" @click="append('和' + o.label)">
          <span>和{{ o.label }}</span
          ><small>{{ o.odds }}</small>
        </button>
      </div>
      <div class="mb-keyboard-options">
        <button v-for="o in options" :key="o.key" @click="append(o.label)">
          {{ o.label }}<small>{{ o.odds }}</small>
        </button>
      </div>
      <div class="mb-keyboard-digits">
        <button
          v-for="n in [
            '1',
            '2',
            '3',
            '4',
            '5',
            '6',
            '7',
            '8',
            '9',
            '=',
            '0',
            '⌫',
          ]"
          :key="n"
          @click="n === '⌫' ? (text = text.slice(0, -1)) : append(n)"
        >
          {{ n }}
        </button>
      </div>
      <footer>
        <button @click="append(' ')">空格</button
        ><button @click="append('\n')">换行</button
        ><button class="mb-confirm-button" @click="submit">确认下注</button>
      </footer>
    </section>
  </div>
</template>
