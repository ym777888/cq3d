<script setup>
/** 列表展示来源时钟和状态，编辑时只向弹窗草稿发送副本。 */
import { computed } from "vue";
import {
  schedules,
  zones,
  localClock,
  operatingState,
  describeHours,
  scheduleFor,
} from "./schedule";
const props = defineProps({
  row: Object,
  now: Number,
  editable: Boolean,
  detailed: Boolean,
  cycle: Object,
});
const emit = defineEmits(["change", "defaults"]);
const hours = computed(() => props.row.schedule);
const source = computed(() =>
  Object.hasOwn(schedules, props.row.game) ? schedules[props.row.game] : null,
);
/** 优先使用服务端阶段，避免夏冬令时切换日的本地时钟歧义。 */
const state = computed(() => {
  const c = props.cycle;
  if (!c) return operatingState(props.row, props.now);
  return c.state === "idle" || c.state === "closed" ? c.phase : "运营中";
});
/** 仅主动切回参考日程时同步匹配的周期和封盘时间。 */
function selectMode(mode) {
  if (mode === "reference") {
    emit("defaults", source.value);
    emit("change", scheduleFor(props.row.game));
  } else
    emit("change", {
      ...hours.value,
      zone: hours.value.zone || "Asia/Shanghai",
      mode,
    });
}
function change(field, value) {
  emit("change", { ...hours.value, [field]: value });
}
</script>
<template>
  <div class="hours">
    <template v-if="editable">
      <el-radio-group :model-value="hours.mode" @change="selectMode">
        <el-radio-button v-if="source" value="reference"
          >跟随游戏规则</el-radio-button
        >
        <el-radio-button v-else value="pending">待确认</el-radio-button>
        <el-radio-button value="custom">自定义</el-radio-button>
      </el-radio-group>
      <div v-if="hours.mode === 'custom'" class="controls">
        <el-select
          aria-label="运营时区"
          :model-value="hours.zone"
          @change="(v) => change('zone', v)"
          ><el-option
            v-for="(title, id) in zones"
            :key="id"
            :value="id"
            :label="title"
        /></el-select>
        <el-input
          type="time"
          step="1"
          aria-label="开始时间"
          :model-value="hours.start"
          @update:model-value="(v) => change('start', v)"
        />
        <span>{{ hours.end < hours.start ? "至次日" : "至" }}</span>
        <el-input
          type="time"
          step="1"
          aria-label="结束时间"
          :model-value="hours.end"
          @update:model-value="(v) => change('end', v)"
        />
      </div>
    </template>
    <template v-else>
      <div>
        {{
          row.collection?.breakStart
            ? hours.start +
              "–" +
              row.collection.breakStart +
              "、" +
              row.collection.breakEnd +
              "–" +
              hours.end
            : describeHours(hours)
        }}
        <el-tag size="small" :type="state === '运营中' ? 'success' : 'info'">{{
          state
        }}</el-tag>
      </div>
      <small v-if="hours.zone"
        >{{ zones[hours.zone] }} {{ localClock(hours.zone, now).time }} ·
        {{ hours.mode === "custom" ? "自定义" : source?.source }}</small
      >
    </template>
    <div v-if="detailed && source" class="hint">
      {{ source.source }}
      · {{ zones[source.zone] }} {{ describeHours(source) }}<br />{{
        source.note
      }}
    </div>
  </div>
</template>
<style scoped>
.hours {
  width: 100%;
  min-width: 0;
  line-height: 1.7;
}
.controls {
  display: grid;
  grid-template-columns: 1.25fr 1fr auto 1fr;
  gap: 8px;
  margin-top: 10px;
  align-items: center;
}
.hint {
  font-size: 13px;
  color: #60728e;
  background: #f5f8fc;
  padding: 8px 12px;
  border-radius: 7px;
  margin-top: 8px;
}
@media (max-width: 540px) {
  .controls {
    grid-template-columns: 1fr auto 1fr;
  }
  .controls .el-select {
    grid-column: 1/-1;
  }
}
</style>
