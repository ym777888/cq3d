<script setup>
/** PC28 仅保存管理员明确指定的单项赔率、限额及启停状态。 */
import { ref } from "vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";
const emit = defineEmits(["saved"]);
const book = ref([]),
  editing = ref(false),
  loading = ref(false),
  draft = ref({});
function select(label) {
  const v = book.value.find((item) => item.label === label);
  draft.value = {
    label,
    odds: v.odds ? Number(v.odds) : undefined,
    minimum: Number(v.minimum ?? 1),
    maximum: Number(v.maximum ?? 100000),
    enabled: v.enabled,
  };
}
/** 新增与行内编辑共用目录，每次打开前获取最新配置。 */
async function open(row) {
  try {
    book.value = await operatorApi("pcBook");
    const current = row
      ? book.value.find(
          (item) => item.play === row.play && item.choice === row.choice,
        )
      : (book.value.find((item) => !item.odds) ?? book.value[0]);
    if (!current) return ElMessage.warning("该选项不在加拿大PC28下单目录内");
    select(current.label);
    editing.value = true;
  } catch (e) {
    ElMessage.error(e.message);
  }
}
defineExpose({ open });
async function save() {
  if (loading.value) return;
  loading.value = true;
  try {
    await operatorApi("setPcRule", draft.value);
    editing.value = false;
    emit("saved");
    ElMessage.success("玩法配置已保存");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div>
    <el-button type="primary" @click="open()">配置加拿大PC28</el-button>
    <el-dialog
      v-model="editing"
      title="加拿大PC28 · 玩法配置"
      width="min(460px,94vw)"
      append-to-body
    >
      <el-form label-position="top">
        <el-form-item label="玩法选项"
          ><el-select :model-value="draft.label" filterable @change="select"
            ><el-option
              v-for="v in book"
              :key="v.label"
              :value="v.label"
              :label="
                v.label +
                ' · ' +
                (v.enabled ? '启用' : v.odds ? '停用' : '未配置')
              " /></el-select
        ></el-form-item>
        <el-form-item label="赔率" required
          ><el-input-number
            v-model="draft.odds"
            :min="0.0001"
            :precision="4"
            :controls="false"
            placeholder="请输入赔率"
        /></el-form-item>
        <el-form-item label="单注下限"
          ><el-input-number
            v-model="draft.minimum"
            :min="1"
            :max="100000"
            :precision="2"
        /></el-form-item>
        <el-form-item label="单注上限"
          ><el-input-number
            v-model="draft.maximum"
            :min="1"
            :max="100000"
            :precision="2"
        /></el-form-item>
        <el-form-item label="状态"
          ><el-radio-group v-model="draft.enabled"
            ><el-radio-button :value="false">停用</el-radio-button
            ><el-radio-button :value="true"
              >启用</el-radio-button
            ></el-radio-group
          ></el-form-item
        >
      </el-form>
      <template #footer
        ><el-button @click="editing = false">取消</el-button
        ><el-button type="primary" :loading="loading" @click="save"
          >保存</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
