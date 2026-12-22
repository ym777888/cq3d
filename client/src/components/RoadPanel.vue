<script setup lang="ts">
/** 参考站右侧走势栏：使用本地结果计算分类统计和连续期数。 */
import { computed, ref } from "vue";
import { results } from "../store";
const props = defineProps<{ game: string; compact?: boolean }>();
const tab = ref("路珠走势"),
  dimension = ref("特码"),
  type = ref("大小"),
  rankType = ref("连续开奖");
const rows = computed(() => results(props.game).slice(0, 90));
const values = computed(() =>
  rows.value.map((r) =>
    dimension.value === "特码" ? r.sum : r.nums[Number(dimension.value[1]) - 1],
  ),
);
const labels = computed(() =>
  values.value.map((n) =>
    type.value === "大小"
      ? n >= (dimension.value === "特码" ? 14 : 5)
        ? "大"
        : "小"
      : n % 2
        ? "单"
        : "双",
  ),
);
const counts = computed(() => ({
  big: values.value.filter((n) => n >= (dimension.value === "特码" ? 14 : 5))
    .length,
  odd: values.value.filter((n) => n % 2).length,
}));
/** 按已发布结果从新到旧统计连续符合条件的期数。 */
const ranks = computed(() =>
  [
    ...["和值", "百位", "十位", "个位"].flatMap((label, i) =>
      ["大", "小", "单", "双"].map((kind) => {
        let count = 0;
        for (const row of rows.value) {
          const n = i ? row.nums[i - 1] : row.sum;
          const matches = [
            n >= (i ? 5 : 14) ? "大" : "小",
            n % 2 ? "单" : "双",
          ].includes(kind);
          if (matches !== (rankType.value === "连续开奖")) break;
          count++;
        }
        return { name: label + kind, count };
      }),
    ),
  ]
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count),
);
</script>
<template>
  <aside class="reference-road" :class="{ compact }">
    <div class="road-tabs">
      <button
        v-for="t in ['路珠走势', '两面长龙排行']"
        :class="{ active: tab === t }"
        @click="tab = t"
      >
        {{ t }}
      </button>
    </div>
    <div class="empty" v-if="!rows.length">暂无开奖数据</div>
    <template v-else-if="tab === '路珠走势'"
      ><div class="road-dimensions">
        <button
          v-for="d in ['特码', '第1球', '第2球', '第3球']"
          :class="{ active: dimension === d }"
          @click="dimension = d"
        >
          {{ d }}
        </button>
      </div>
      <div class="road-counts">
        <button @click="type = '大小'">
          <b class="red-text">大 {{ counts.big }}</b
          ><b class="blue-text">小 {{ rows.length - counts.big }}</b></button
        ><button @click="type = '单双'">
          <b class="red-text">单 {{ counts.odd }}</b
          ><b class="blue-text">双 {{ rows.length - counts.odd }}</b>
        </button>
      </div>
      <h4>
        珠盘路 <small>{{ type }}</small>
      </h4>
      <div class="bead-grid">
        <span
          v-for="(n, i) in labels.slice(0, 66)"
          :key="i"
          :class="n === '大' || n === '单' ? 'red-bead' : 'blue-bead'"
          >{{ n }}</span
        >
      </div>
      <h4>大路</h4>
      <div class="bead-grid hollow">
        <span
          v-for="(n, i) in labels.slice(0, 44)"
          :key="i"
          :class="n === '大' || n === '单' ? 'red-bead' : 'blue-bead'"
          >{{ i % 4 === 0 ? "" : " " }}</span
        >
      </div></template
    ><template v-else
      ><div class="rank-tabs">
        <button
          v-for="t in ['连续开奖', '连续未开']"
          :class="{ active: rankType === t }"
          @click="rankType = t"
        >
          {{ t }}
        </button>
      </div>
      <div v-for="r in ranks" class="rank-row">
        <span>{{ r.name }}</span><b>{{ r.count }}期</b>
      </div></template
    >
  </aside>
</template>
