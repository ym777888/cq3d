<script setup>
/** 每类说明独立保留选区与撤销历史，关闭弹窗后丢弃草稿。 */
import { ref, shallowReactive } from "vue";
import { ElMessage } from "element-plus";
import RichTextEditor from "./RichTextEditor.vue";
import { operatorApi } from "./operator";

const props = defineProps({ game: { type: Object, required: true } });
const emit = defineEmits(["closed", "saved"]);
const visible = ref(true),
  saving = ref(false),
  active = ref("calculationRules");
const labels = { calculationRules: "游戏计算规则", bettingRules: "投注规则" };

const fields = shallowReactive({});
/** 仅提交已编辑的说明，空文档清除对应规则。 */
async function save() {
  if (saving.value) return;
  const changes = {};
  for (const [key, field] of Object.entries(fields)) {
    if (!field?.dirty) continue;
    if (field.length > 5000) {
      active.value = key;
      return ElMessage.warning(labels[key] + "不能超过 5000 字");
    }
    changes[key] = field.read();
  }
  if (!Object.keys(changes).length) {
    visible.value = false;
    return;
  }
  saving.value = true;
  try {
    await operatorApi("saveGameRules", { game: props.game.id, ...changes });
    emit("saved");
    visible.value = false;
    ElMessage.success("规则已保存");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="game.game + ' · 编辑规则'"
    class="game-rule-dialog"
    width="80vw"
    align-center
    append-to-body
    :close-on-click-modal="false"
    :show-close="!saving"
    :close-on-press-escape="!saving"
    @closed="emit('closed')"
  >
    <el-radio-group v-model="active" aria-label="规则类型">
      <el-radio-button v-for="(label, key) in labels" :key="key" :value="key">{{
        label
      }}</el-radio-button>
    </el-radio-group>
    <RichTextEditor
      v-for="(label, key) in labels"
      :key="key"
      :ref="(el) => (fields[key] = el)"
      v-show="active === key"
      :initial="game[key] || ''"
      :label="label"
    />
    <template #footer>
      <span class="rule-count">{{ fields[active]?.length || 0 }} / 5000</span>
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style>
.el-dialog.game-rule-dialog {
  height: 80vh;
  height: 80dvh;
  display: flex;
  flex-direction: column;
}
.game-rule-dialog .el-dialog__body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.game-rule-dialog .rule-workspace {
  margin-top: 14px;
}
.game-rule-dialog .rule-count {
  float: left;
  line-height: 32px;
  color: var(--el-text-color-secondary);
}
</style>
