<script setup>
/** 只查已保存的服务端模板。试用号码与正式开奖结果分开展示。 */
import { ref } from "vue";
import { operatorApi } from "./operator";
const props = defineProps({ row: { type: Object, required: true } });
const date = ref(
  new Date(Date.now() + 28800000)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", ""),
);
const pending = ref(""),
  result = ref(null),
  error = ref("");
async function query(mode) {
  if (pending.value) return;
  pending.value = mode;
  result.value = null;
  error.value = "";
  try {
    result.value = await operatorApi("drawPreview", {
      game: props.row.id,
      mode,
      date: date.value,
    });
  } catch (e) {
    error.value = e.message;
  } finally {
    pending.value = "";
  }
}
</script>
<template>
  <section class="preview">
    <h3>开奖结果查询</h3>
    <p v-if="result?.trial">
      试用号码首位随机变化，仅供核对接口，不发布或结算。
    </p>
    <div class="controls">
      <el-button
        type="primary"
        :disabled="!!pending || !row.latestDrawApi"
        :loading="pending === 'latest'"
        @click="query('latest')"
        >最新查询</el-button
      >
      <el-date-picker
        v-model="date"
        type="date"
        value-format="YYYYMMDD"
        :clearable="false"
        :disabled="!!pending"
        style="width: 155px"
        @change="result = null"
      />
      <el-button
        :disabled="!!pending || !date || !row.datedDrawApi"
        :loading="pending === 'date'"
        @click="query('date')"
        >按日期查询</el-button
      >
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <pre v-if="result?.raw !== undefined">{{ result.raw || "响应为空" }}</pre>
    <template v-else-if="result">
      <p>
        共 {{ result.records.length }} 期
        <span v-if="result.next"> · 下期开奖 {{ result.next }}</span>
      </p>
      <el-table :data="result.records" max-height="280">
        <el-table-column prop="period" label="期号" min-width="115" />
        <el-table-column prop="digits" label="试用号码" width="95" />
        <el-table-column prop="time" label="开奖时间" min-width="170" />
      </el-table>
    </template>
  </section>
</template>
<style scoped>
pre {
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--el-fill-color-light);
  padding: 12px;
  border-radius: var(--el-border-radius-base);
}
.preview {
  margin-top: 16px;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 14px;
}
.controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
p {
  font-size: 13px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
  margin: 10px 0;
}
[role="alert"] {
  color: var(--el-color-danger);
}
</style>
