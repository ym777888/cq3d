<script setup lang="ts">
/** 所有房间共用聊天选号弹窗。分类只影响展示，选中及提交始终使用服务端的完整标签。 */
import { computed, onMounted, ref } from "vue";
import { Minus, Plus } from "lucide-vue-next";
import { inputCents } from "../room";
import Pc28Betting from "./Pc28Betting.vue";
import Fc3dBetting from "./Fc3dBetting.vue";
import Pl3Betting from "./Pl3Betting.vue";
import Ca3dBetting from "./Ca3dBetting.vue";
import BingoBetting from "./BingoBetting.vue";
import CqsscBetting from "./CqsscBetting.vue";
import type { Choice } from "./picker";
const props = defineProps<{
  game: string;
  catalog?: Choice[];
  rates: { label: string; play: string; choice: string; odds: string }[];
  selected: string[];
  loading: boolean;
  open: boolean;
  error: string;
  roundWarning?: string;
}>();
const amount = defineModel<string>("amount", { required: true });
const group = defineModel<string>("group", { required: true });
const emit = defineEmits<{
  close: [];
  pick: [label: string];
  adjust: [action: string];
  reset: [];
  prepare: [];
}>();
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
/** 未接入的彩种不回落到已有玩法。 */
const pages = new Map<string, import("vue").Component>([
  ["加拿大PC28", Pc28Betting],
  ["重庆时时彩", CqsscBetting],
  ["福彩3D", Fc3dBetting],
  ["体彩排列3", Pl3Betting],
  ["加拿大28(3D)", Ca3dBetting],
  ["宾果28(3D)", BingoBetting],
]);
const page = computed(() => pages.get(props.game));
</script>
<template>
  <dialog
    ref="dialog"
    aria-label="聊天下注"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <section>
      <component
        :is="page"
        v-model:group="group"
        :catalog="catalog"
        :rates="rates"
        :loading="loading"
        :selected="selected"
        @close="emit('close')"
        @pick="emit('pick', $event)"
      />
      <p
        role="status"
        v-if="loading || roundWarning || error || !open || !rates.length"
      >
        {{
          loading
            ? "正在获取赔率…"
            : roundWarning || error || (!open ? "当前未开盘" : "暂无已开放玩法")
        }}
      </p>
      <div class="stake" role="group" aria-label="设置单注金额">
        <button
          :disabled="loading"
          aria-label="减少100元"
          @click="emit('adjust', '-')"
        >
          <Minus :size="17" />
        </button>
        <input
          v-model="amount"
          inputmode="decimal"
          maxlength="9"
          aria-label="单注金额"
          placeholder="单注金额"
        />
        <button
          :disabled="loading"
          aria-label="增加100元"
          @click="emit('adjust', '+')"
        >
          <Plus :size="17" />
        </button>
        <button
          v-for="key in ['最大', '最小', '一半', '梭哈']"
          :key="key"
          :disabled="loading"
          @click="emit('adjust', key)"
        >
          {{ key }}
        </button>
      </div>
      <footer>
        <span aria-live="polite"
          >共 <b>{{ selected.length }}</b> 注 ·
          <b>{{ ((selected.length * inputCents(amount)) / 100).toFixed(2) }}</b>
          元</span
        >
        <button
          :disabled="loading || !open || !rates.length || !!roundWarning"
          @click="emit('prepare')"
        >
          下注
        </button>
        <button class="reset" @click="emit('reset')">重置</button>
      </footer>
    </section>
  </dialog>
</template>
<style scoped>
dialog {
  position: fixed;
  inset: auto 0 0;
  width: min(100%, 500px);
  max-width: none;
  max-height: none;
  margin: 0 auto;
  border: 0;
  padding: 0;
  color: #333;
  background: white;
  font:
    clamp(14px, 4.1vw, 17px) Arial,
    "Microsoft YaHei",
    sans-serif;
}
dialog::backdrop {
  background: #0008;
}
section {
  display: grid;
  grid-template-columns: 26% minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto auto auto;
  height: min(537px, 86dvh);
  --line: 1px solid #ccc;
}
button,
input {
  font: inherit;
  color: inherit;
  background: white;
  border: none;
  min-width: 0;
  padding: 0;
}
button {
  cursor: pointer;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
p,
.stake,
footer {
  grid-column: 1/-1;
}
p {
  grid-row: 2;
  margin: 0;
  padding: 6px;
  background: #fff2e9;
  color: #bc1800;
  text-align: center;
  font-size: 14px;
}
.stake {
  grid-row: 3;
  display: grid;
  align-items: center;
  grid-template-columns: 36px minmax(0, 1fr) 36px repeat(4, minmax(42px, 12%));
  gap: 4px;
  padding: 7px 6px;
  border-top: var(--line);
  background: #fff8f6;
}
.stake button,
.stake input {
  height: 38px;
  border-radius: 5px;
  border: 1px solid #e6bab3;
  color: #b42110;
  font-size: 14px;
  display: grid;
  place-items: center;
}
.stake button:active {
  background: #ffe2db;
}
.stake input {
  color: #222;
  text-align: center;
  font-size: 16px;
  width: 100%;
  box-sizing: border-box;
}
@media (max-width: 365px) {
  .stake {
    grid-template-columns: 31px minmax(0, 1fr) 31px repeat(4, 36px);
    gap: 3px;
    padding-inline: 4px;
  }
  .stake button {
    font-size: 13px;
  }
}
footer {
  grid-row: 4;
  display: grid;
  grid-template-columns: 1fr 19% 19%;
  align-items: center;
  gap: 6px;
  background: linear-gradient(#bb1200, #a50900);
  color: white;
  text-align: center;
  padding: 3px 4px max(3px, env(safe-area-inset-bottom)) 10px;
}
footer b {
  color: #ffef00;
}
footer button {
  height: 40px;
  border-radius: 5px;
}
footer span {
  font-size: 14px;
  overflow-wrap: anywhere;
}
footer button {
  background: #d82000;
  border: 1px solid white;
  font-size: 14px;
}
footer button:disabled {
  background: #8f4841;
  border-color: #e4a79f;
  color: #ffe7e4;
  opacity: 1;
}
footer .reset {
  color: #159df8;
  background: white;
  border-color: #222;
}
</style>
