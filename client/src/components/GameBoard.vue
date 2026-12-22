<script setup lang="ts">
/** 按参考页分别呈现主盘、定位、各3D号码表与组合选择页；输出本地明细。 */
import { computed, ref, watch } from "vue";
import BetGrid, { type BetOption } from "./BetGrid.vue";
import RoadPanel from "./RoadPanel.vue";
import { store, results } from "../store";
import { useRoute, useRouter } from "vue-router";
import {
  createGroups,
  subtypesFor,
  previewCombinations,
} from "../play-options";
const route = useRoute(),
  router = useRouter();
const props = defineProps<{ game: string; play: string }>();
const emit = defineEmits<{
  presets: [];
  notice: [text: string];
}>();
const selected = ref<string[]>([]),
  amounts = ref<Record<string, number>>({}),
  amount = ref(20),
  sub = ref(""),
  filter = ref(""),
  numberPage = ref(1),
  digits = ref<string[]>([]),
  bankers = ref<string[]>([]),
  drags = ref<string[]>([]),
  trendType = ref("和值"),
  trendCount = ref(30);
const numbers = Array.from({ length: 10 }, (_, i) => String(i));
const subtypes = computed(() => subtypesFor(props.play));
const isBuilder = computed(
  () =>
    ["全复式", "全胆拖", "沾边赖"].includes(props.play) ||
    /码|胆拖/.test(sub.value),
);
const isBanker = computed(
  () => props.play === "全胆拖" || sub.value.includes("胆拖"),
);
/** 组合生成只用于明细预览，不实现参考站未核实的组合结算规则。 */
const generated = computed(() =>
  previewCombinations(
    props.play,
    sub.value,
    digits.value,
    bankers.value,
    drags.value,
  ),
);
const groups = computed(() =>
  createGroups(props.game, props.play, sub.value, filter.value, store.rules),
);

const visibleGroups = computed(() =>
  groups.value.map((g) => ({
    ...g,
    items:
      g.items.length > 100
        ? g.items.slice((numberPage.value - 1) * 100, numberPage.value * 100)
        : g.items,
  })),
);
const numberCount = computed(() => groups.value[0]?.items.length || 0);
const itemMap = computed(
  () => new Map(groups.value.flatMap((g) => g.items).map((i) => [i.key, i])),
);
const items = computed(() =>
  isBuilder.value
    ? generated.value.map((code) => ({
        content: `${props.play} · ${sub.value || "号码"} ${code}`,
        amount: Number(amount.value),
      }))
    : selected.value.map((key) => ({
        content: `${props.play} · ${key}`,
        amount: Number(amounts.value[key] ?? amount.value),
      })),
);
const total = computed(() => items.value.reduce((s, i) => s + i.amount, 0));
const trendRows = computed(() =>
  results(props.game).slice(0, trendCount.value),
);
/** 选项和金额共享选择状态；清空单项输入也撤回该项选择。 */
function setAmount(key: string, value: number | undefined) {
  if (value === undefined) {
    delete amounts.value[key];
    selected.value = selected.value.filter((k) => k !== key);
  } else {
    amounts.value[key] = value;
    if (!selected.value.includes(key)) selected.value.push(key);
  }
}
/** 切换独立号码的选中状态。 */
function toggle(key: string) {
  selected.value = selected.value.includes(key)
    ? selected.value.filter((k) => k !== key)
    : [...selected.value, key];
}
/** 每个号码组的快捷选择作用于该组，不污染其他玩法。 */
function chooseNumbers(target: "digits" | "bankers" | "drags", type: string) {
  const data =
    type === "全"
      ? numbers
      : type === "大"
        ? numbers.slice(5)
        : type === "小"
          ? numbers.slice(0, 5)
          : type === "单"
            ? numbers.filter((n) => Number(n) % 2)
            : type === "双"
              ? numbers.filter((n) => Number(n) % 2 === 0)
              : [];
  if (target === "digits") digits.value = [...data];
  if (target === "bankers") bankers.value = [...data];
  if (target === "drags")
    drags.value = data.filter((n) => !bankers.value.includes(n));
}
/** 胆码与拖码互斥，限制胆码数量以防无效预览。 */
function toggleDigit(target: "digits" | "bankers" | "drags", n: string) {
  const value =
    target === "digits" ? digits : target === "bankers" ? bankers : drags;
  if (target === "drags" && bankers.value.includes(n)) return;
  if (
    target === "bankers" &&
    !value.value.includes(n) &&
    value.value.length >= 2
  )
    return emit("notice", "胆码最多选择2个");
  value.value = value.value.includes(n)
    ? value.value.filter((v) => v !== n)
    : [...value.value, n];
  if (target === "bankers")
    drags.value = drags.value.filter((v) => !bankers.value.includes(v));
}
/** 切换玩法时清空选号草稿，保留已有订单。 */
function reset() {
  selected.value = [];
  amounts.value = {};
  digits.value = [];
  bankers.value = [];
  drags.value = [];
}
watch(
  () => [props.game, props.play],
  () => {
    reset();
    sub.value = subtypes.value.includes(String(route.query.sub))
      ? String(route.query.sub)
      : subtypes.value[0] || "";
    filter.value = "";
    numberPage.value = 1;
  },
  { immediate: true },
);
watch(
  () => route.query.sub,
  (value) => {
    if (subtypes.value.includes(String(value))) sub.value = String(value);
  },
);
/** 将子玩法写入路由，支持刷新与浏览器后退恢复。 */
function chooseSubtype(value: string) {
  sub.value = value;
  router.push({ path: route.path, query: { ...route.query, sub: value } });
}
watch(sub, reset);
watch(filter, () => (numberPage.value = 1));
</script>
<template>
  <div class="reference-game-layout">
    <div class="reference-game-main">
      <div class="blue-section-title">
        <strong>{{ game }} — {{ play === "直选" ? "三字定位" : play }}</strong>
      </div>
      <template v-if="play === '结果走势'"
        ><div class="reference-filter">
          <label
            >走势类型<select v-model="trendType">
              <option>和值</option>
              <option>跨度</option>
              <option>百位</option>
              <option>十位</option>
              <option>个位</option>
            </select></label
          ><label
            >期数<select v-model.number="trendCount">
              <option :value="30">30期</option>
              <option :value="60">60期</option>
              <option :value="90">90期</option>
            </select></label
          >
        </div>
        <div class="table-scroll">
          <table class="trend-matrix">
            <thead>
              <tr>
                <th>期次</th>
                <th>号码</th>
                <th v-for="n in trendType === '和值' ? 28 : 10">{{ n - 1 }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in trendRows">
                <td>{{ r.period }}</td>
                <td>{{ r.nums.join(" ") }}</td>
                <td v-for="n in trendType === '和值' ? 28 : 10">
                  <b
                    v-if="
                      (trendType === '和值'
                        ? r.sum
                        : trendType === '跨度'
                          ? r.span
                          : r.nums[
                              ['百位', '十位', '个位'].indexOf(trendType)
                            ]) ===
                      n - 1
                    "
                    class="trend-hit"
                    >{{ n - 1 }}</b><span v-else>·</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div></template
      >
      <template v-else
        ><div v-if="subtypes.length" class="reference-subtypes">
          <button
            v-for="t in subtypes"
            :class="{ active: sub === t }"
            @click="chooseSubtype(t)"
          >
            {{ t }}
          </button>
        </div>
        <template v-if="isBuilder"
          ><section class="reference-builder">
            <h3>
              {{ isBanker ? "胆 当前选中：" + bankers.join(" ") : sub || play }}
            </h3>
            <div class="digit-picker">
              <button
                v-for="n in numbers"
                :class="{ selected: (isBanker ? bankers : digits).includes(n) }"
                @click="toggleDigit(isBanker ? 'bankers' : 'digits', n)"
              >
                {{ n }}</button><button
                v-for="t in ['全', '大', '小', '单', '双', '清']"
                class="quick-pick"
                @click="chooseNumbers(isBanker ? 'bankers' : 'digits', t)"
              >
                {{ t }}
              </button>
            </div>
            <template v-if="isBanker"
              ><h3>拖</h3>
              <div class="digit-picker">
                <button
                  v-for="n in numbers"
                  :disabled="bankers.includes(n)"
                  :class="{ selected: drags.includes(n) }"
                  @click="toggleDigit('drags', n)"
                >
                  {{ n }}</button><button
                  v-for="t in ['全', '大', '小', '单', '双', '清']"
                  class="quick-pick"
                  @click="chooseNumbers('drags', t)"
                >
                  {{ t }}
                </button>
              </div></template
            >
            <h3>
              注单号码 <small>共 {{ generated.length }} 笔明细</small>
            </h3>
            <div class="generated-numbers">
              <span v-for="n in generated" :key="n">{{ n }}</span>
              <p v-if="!generated.length">
                {{
                  isBanker
                    ? "请选择胆码与拖码"
                    : "请选择至少" + (play === "组选三" ? "2" : "3") + "个号码"
                }}，生成号码预览
              </p>
            </div>
          </section></template
        >
        <template v-else
          ><div v-if="numberCount > 50" class="reference-filter">
            <label
              >号码筛选<input v-model="filter" placeholder="输入号码" /></label
            ><span>共 {{ numberCount }} 项</span
            ><button
              class="secondary"
              @click="
                selected = groups
                  .flatMap((g) => g.items)
                  .slice((numberPage - 1) * 100, numberPage * 100)
                  .map((i) => i.key)
              "
            >
              选择本页</button
            ><button class="secondary" @click="selected = []">清除选择</button>
          </div>
          <template v-if="game !== '加拿大PC28' && play === '两面'"
            ><div class="table-scroll reference-sides-matrix">
              <table>
                <thead>
                  <tr>
                    <th></th>
                    <th v-for="side in ['大', '小', '单', '双', '质', '合']">
                      {{ side }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="group in groups.slice(0, -1)">
                    <th>{{ group.title }}</th>
                    <td
                      v-for="side in ['大', '小', '单', '双', '质', '合']"
                      :class="{
                        chosen: selected.includes(group.title + ' ' + side),
                      }"
                    >
                      <div
                        v-if="
                          group.title !== '和值' || !['质', '合'].includes(side)
                        "
                        class="matrix-choice"
                      >
                        <button
                          @click="toggle(group.title + ' ' + side)"
                          :aria-pressed="
                            selected.includes(group.title + ' ' + side)
                          "
                        >
                          {{
                            itemMap.get(group.title + " " + side)?.odds || side
                          }}</button><input
                          type="number"
                          min="1"
                          :aria-label="group.title + side + '金额'"
                          :value="amounts[group.title + ' ' + side] ?? ''"
                          @input="
                            setAmount(
                              group.title + ' ' + side,
                              ($event.target as HTMLInputElement).value === ''
                                ? undefined
                                : Number(
                                    ($event.target as HTMLInputElement).value,
                                  ),
                            )
                          "
                        />
                      </div>
                      <span v-else>—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <BetGrid
              title="全包"
              :items="groups[groups.length - 1].items"
              :columns="4"
              :selected="selected"
              :amounts="amounts"
              @toggle="toggle"
              @amount="setAmount" /></template
          ><template v-else
            ><BetGrid
              v-for="group in visibleGroups"
              :key="group.title"
              :title="group.title"
              :items="group.items"
              :columns="group.columns"
              :selected="selected"
              :amounts="amounts"
              @toggle="toggle"
              @amount="setAmount"
          /></template>
          <div v-if="numberCount > 100" class="pagination">
            <span>共 {{ numberCount }} 项</span
            ><button :disabled="numberPage === 1" @click="numberPage--">
              上一页</button
            ><b>{{ numberPage }} / {{ Math.ceil(numberCount / 100) }}</b
            ><button
              :disabled="numberPage * 100 >= numberCount"
              @click="numberPage++"
            >
              下一页
            </button>
          </div></template
        >
        <div class="reference-bet-footer">
          <button
            class="icon-button"
            aria-label="预设金额"
            @click="emit('presets')"
          >
            ⚙
          </button>
          <div class="reference-chips">
            <button
              v-for="n in store.presets"
              :class="{ active: amount === n }"
              @click="amount = n"
            >
              {{ n }}
            </button>
          </div>
          <label
            >金额<input
              type="number"
              v-model.number="amount"
              min="1"
              step="0.01" /></label
          ><span>已选 {{ items.length }} 笔 / {{ total.toFixed(2) }}</span
          ><button class="secondary" @click="reset">重置</button>
        </div></template
      >
    </div>
    <RoadPanel :game="game" />
  </div>
</template>
