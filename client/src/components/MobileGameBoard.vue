<script setup lang="ts">
/** 移动参考“点击版”：左侧玩法、右侧折叠选项与底部金额操作。 */
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { pcPlays, threePlays, gamePath } from "../catalog";
import {
  createGroups,
  subtypesFor,
  previewCombinations,
} from "../play-options";
import { store, type Order } from "../store";
import QuickPage from "./QuickPage.vue";
import RoadPanel from "./RoadPanel.vue";
const props = defineProps<{ game: string; play: string }>(),
  emit = defineEmits<{
    notice: [text: string];
    detail: [order: Order];
  }>(),
  route = useRoute(),
  router = useRouter();
const sub = ref(""),
  collapsed = ref<string[]>([]),
  selected = ref<string[]>([]),
  amount = ref(20),
  showAmount = ref(false),
  search = ref(""),
  page = ref(1),
  digits = ref<string[]>([]),
  bankers = ref<string[]>([]),
  drags = ref<string[]>([]);
const plays = computed(() =>
    props.game === "加拿大PC28" ? pcPlays : threePlays,
  ),
  subtypes = computed(() => subtypesFor(props.play)),
  builder = computed(
    () =>
      ["全复式", "全胆拖", "沾边赖"].includes(props.play) ||
      /码|胆拖/.test(sub.value),
  ),
  isBanker = computed(
    () => props.play === "全胆拖" || sub.value.includes("胆拖"),
  ),
  generated = computed(() =>
    previewCombinations(
      props.play,
      sub.value,
      digits.value,
      bankers.value,
      drags.value,
    ),
  );
const groups = computed(() =>
  createGroups(
    props.game,
    props.play,
    sub.value,
    search.value,
    store.rules,
  ).map((g) => ({
    ...g,
    items:
      g.title === "和值"
        ? [...g.items].sort((a, b) => Number(a.label) - Number(b.label))
        : g.items,
  })),
);
const options = computed(() => groups.value.flatMap((g) => g.items));
const items = computed(() =>
  builder.value
    ? generated.value.map((n) => ({
        content: `${props.play} · ${sub.value} ${n}`,
        amount: Number(amount.value),
      }))
    : selected.value.map((key) => ({
        content: `${props.play} · ${key}`,
        amount: Number(amount.value),
      })),
);
watch(
  () => [props.game, props.play],
  () => {
    sub.value = subtypes.value.includes(String(route.query.sub))
      ? String(route.query.sub)
      : subtypes.value[0] || "";
    selected.value = [];
    collapsed.value = [];
    digits.value = [];
    bankers.value = [];
    drags.value = [];
    page.value = 1;
    search.value = "";
    showAmount.value = false;
  },
  { immediate: true },
);
watch(sub, () => {
  selected.value = [];
  digits.value = [];
  bankers.value = [];
  drags.value = [];
  page.value = 1;
});
watch(search, () => (page.value = 1));
/** 选项只产生本地草稿，确认后交给外层统一弹窗创建记录。 */
function select(key: string) {
  selected.value = selected.value.includes(key)
    ? selected.value.filter((n) => n !== key)
    : [...selected.value, key];
}
/** 折叠长列表，减少窄屏滚动距离。 */
function fold(title: string) {
  collapsed.value = collapsed.value.includes(title)
    ? collapsed.value.filter((t) => t !== title)
    : [...collapsed.value, title];
}
/** 子玩法写入路由，刷新仍能定位当前页签。 */
function changeSub(value: string) {
  sub.value = value;
  router.push({ path: route.path, query: { ...route.query, sub: value } });
}
/** 胆码和拖码互斥，保留手机触控下的清晰选择反馈。 */
function digit(target: "digits" | "bankers" | "drags", n: string) {
  const list =
    target === "digits" ? digits : target === "bankers" ? bankers : drags;
  if (target === "drags" && bankers.value.includes(n)) return;
  if (
    target === "bankers" &&
    !bankers.value.includes(n) &&
    bankers.value.length >= 2
  )
    return emit("notice", "胆码最多2个");
  list.value = list.value.includes(n)
    ? list.value.filter((v) => v !== n)
    : [...list.value, n];
  if (target === "bankers")
    drags.value = drags.value.filter((v) => !bankers.value.includes(v));
}
/** 清空本轮选号草稿，不修改已创建的订单。 */
function reset() {
  selected.value = [];
  digits.value = [];
  bankers.value = [];
  drags.value = [];
}
</script>
<template>
  <div class="mb-click-layout" :class="{ 'has-selections': items.length > 0 }">
    <nav class="mb-play-sidebar" aria-label="手机玩法菜单">
      <button
        v-for="p in plays"
        :key="p.id"
        :class="{ active: play === p.name }"
        @click="router.push(gamePath(game, p.name))"
      >
        {{ p.name === "全复式" ? "复式" : p.name }}
      </button>
    </nav>
    <main class="mb-options-pane">
      <QuickPage
        v-if="play === '快译'"
        :game="game"
        @notice="emit('notice', $event)"
        @detail="emit('detail', $event)"
      />
      <RoadPanel v-else-if="play === '结果走势'" :game="game" />
      <template v-else
        ><div v-if="subtypes.length" class="mb-subtypes">
          <button
            v-for="t in subtypes"
            :class="{ active: sub === t }"
            @click="changeSub(t)"
          >
            {{ t }}
          </button>
        </div>
        <template v-if="builder"
          ><section class="mb-option-section">
            <h3>{{ isBanker ? "胆" : sub || play }}</h3>
            <div class="mb-digit-grid">
              <button
                v-for="n in 10"
                :class="{
                  selected: (isBanker ? bankers : digits).includes(
                    String(n - 1),
                  ),
                }"
                @click="digit(isBanker ? 'bankers' : 'digits', String(n - 1))"
              >
                {{ n - 1 }}
              </button>
            </div>
            <template v-if="isBanker"
              ><h3>拖</h3>
              <div class="mb-digit-grid">
                <button
                  v-for="n in 10"
                  :disabled="bankers.includes(String(n - 1))"
                  :class="{ selected: drags.includes(String(n - 1)) }"
                  @click="digit('drags', String(n - 1))"
                >
                  {{ n - 1 }}
                </button>
              </div></template
            >
            <h3>
              注单号码 <small>{{ generated.length }}笔</small>
            </h3>
            <div class="mb-generated">
              <span v-for="n in generated" :key="n">{{ n }}</span>
              <p v-if="!generated.length">选择号码后预览明细</p>
            </div>
          </section></template
        >
        <template v-else
          ><div v-if="options.length > 60" class="mb-number-search">
            <input
              v-model="search"
              inputmode="numeric"
              placeholder="搜索号码"
            /><span>{{ options.length }}项</span>
          </div>
          <section
            v-for="group in groups"
            :key="group.title"
            class="mb-option-section"
          >
            <button class="mb-group-heading" @click="fold(group.title)">
              {{ group.title }}
              <span>{{ collapsed.includes(group.title) ? "⌄" : "⌃" }}</span>
            </button>
            <div
              v-if="!collapsed.includes(group.title)"
              class="mb-option-grid"
              :class="{
                'number-options':
                  /^和值$/.test(group.title) ||
                  [
                    '独胆',
                    '双飞',
                    '直选',
                    '组选三',
                    '组选六',
                    '一码定',
                    '二码定',
                  ].includes(play),
              }"
            >
              <button
                v-for="option in group.items.slice(
                  (page - 1) * 100,
                  page * 100,
                )"
                :key="option.key"
                :class="{ selected: selected.includes(option.key) }"
                :aria-pressed="selected.includes(option.key)"
                @click="select(option.key)"
              >
                <span>{{ option.label }}</span><strong>{{
                  option.odds
                }}</strong>
              </button>
            </div>
          </section>
          <div v-if="options.length > 100" class="mb-pager">
            <button :disabled="page <= 1" @click="page--">上一页</button
            ><span>{{ page }} / {{ Math.ceil(options.length / 100) }}</span
            ><button :disabled="page * 100 >= options.length" @click="page++">
              下一页
            </button>
          </div></template
        ></template
      >
    </main>
    <div v-if="items.length && play !== '快译'" class="mb-selection-bar">
      <button @click="reset">清空</button
      ><button class="mb-selected-total" @click="showAmount = true">
        已选 {{ items.length }} 注
        <strong>¥ {{ (items.length * amount).toFixed(2) }}</strong></button
      ><button class="mb-confirm-button" @click="showAmount = true">
        金额
      </button>
    </div>
    <div
      v-if="showAmount"
      class="mb-sheet-overlay"
      @click.self="showAmount = false"
    >
      <section class="mb-amount-sheet">
        <header>
          <h3>设置金额</h3>
          <button aria-label="关闭" @click="showAmount = false">×</button>
        </header>
        <label
          >每注金额<input
            v-model.number="amount"
            type="number"
            min="1"
            max="100000"
            step="0.01"
        /></label>
        <div class="mb-amount-chips">
          <button
            v-for="n in store.presets"
            :class="{ active: amount === n }"
            @click="amount = n"
          >
            {{ n }}
          </button>
        </div>
        <p>
          共 {{ items.length }} 注
          <strong>¥ {{ (items.length * amount).toFixed(2) }}</strong>
        </p>
        <button class="mb-confirm-button" @click="showAmount = false">
          返回
        </button>
      </section>
    </div>
  </div>
</template>
