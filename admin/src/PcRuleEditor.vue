<script setup>
/** 按彩种保存管理员明确指定的单项赔率、限额及启停状态。 */
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";
const props = defineProps({ games: Array, rules: Array, filterGame: String });
const emit = defineEmits(["saved"]);
const book = ref([]),
  editing = ref(false),
  loading = ref(false),
  draft = ref({});
const bulk = ref(false);
const changingStatus = computed(() => bulk.value === "status");
const action = computed(() => (draft.value.enabled ? "开启" : "关闭"));
const affected = computed(() => {
  const all = draft.value.game === "all";
  const name = props.games.find((g) => g.id === draft.value.game)?.game;
  return props.rules.filter(
    (r) =>
      (all || r.game === name) &&
      (!changingStatus.value ||
        r.status === (draft.value.enabled ? "停用" : "启用")),
  ).length;
});
/** 默认沿用当前彩种筛选，范围始终覆盖全部分页和停用项。 */
function openLimits() {
  openBulk("limits");
}
/** 启停与限额使用同一范围选择器，每次打开清空上次操作的字段。 */
function openBulk(kind, enabled) {
  if (loading.value) return;
  bulk.value = kind;
  draft.value = {
    game: props.games.find((g) => g.game === props.filterGame)?.id ?? "all",
    ...(kind === "status" ? { enabled } : {}),
  };
  editing.value = true;
}
/** 切换范围时保留已填限额，单项编辑则重新加载该彩种的玩法。 */
function changeGame(game) {
  if (bulk.value) draft.value.game = game;
  else void open(null, game);
}
function select(label) {
  const v = book.value.find((item) => item.label === label);
  draft.value = {
    game: draft.value.game,
    label,
    odds: v.odds ? Number(v.odds) : undefined,
    minimum: Number(v.minimum ?? 1),
    maximum: Number(v.maximum ?? 100000),
    enabled: v.enabled,
  };
}
/** 新增与行内编辑共用目录，每次打开前获取最新配置。 */
async function open(
  row,
  game = row ? props.games.find((g) => g.game === row.game)?.id : "pc28",
) {
  if (!game || loading.value) return;
  loading.value = true;
  try {
    book.value = await operatorApi("pcBook", { game });
    const current = row
      ? book.value.find(
          (item) => item.play === row.play && item.choice === row.choice,
        )
      : (book.value.find((item) => !item.odds) ?? book.value[0]);
    if (!current) return ElMessage.warning("该选项不在当前彩种下单目录内");
    bulk.value = false;
    draft.value.game = game;
    select(current.label);
    editing.value = true;
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
defineExpose({ open });
/** 启停只提交范围、目标状态和确认数量，金额编辑独立校验。 */
async function save() {
  if (loading.value) return;
  loading.value = true;
  try {
    if (changingStatus.value) {
      if (!affected.value) return;
      const { game, enabled } = draft.value;
      const result = await operatorApi("setRuleStatus", {
        game,
        enabled,
        expectedCount: affected.value,
      });
      editing.value = false;
      emit("saved");
      ElMessage.success("已" + action.value + " " + result.count + " 项玩法");
      return;
    }
    const { minimum, maximum } = draft.value;
    if (bulk.value && minimum == null && maximum == null)
      return ElMessage.warning("请至少填写一个限额");
    if (minimum != null && maximum != null && minimum > maximum)
      return ElMessage.warning("单注下限不能超过上限");
    const result = await operatorApi(
      bulk.value ? "setRuleLimits" : "setPcRule",
      draft.value,
    );
    editing.value = false;
    emit("saved");
    ElMessage.success(
      bulk.value
        ? "已保存 " + result.count + " 项玩法的单注限额"
        : "玩法配置已保存",
    );
  } catch (e) {
    if (e.status === 409 && changingStatus.value) {
      editing.value = false;
      emit("saved");
    }
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div class="rule-actions">
    <el-button :disabled="loading" @click="openBulk('status', true)"
      >批量开启玩法</el-button
    >
    <el-button
      :disabled="loading"
      type="danger"
      plain
      @click="openBulk('status', false)"
      >批量关闭玩法</el-button
    >
    <el-button :disabled="loading" @click="openLimits"
      >批量修改单注限额</el-button
    >
    <el-button type="primary" @click="open()">配置玩法</el-button>
    <el-dialog
      v-model="editing"
      :show-close="!loading"
      :close-on-click-modal="!loading"
      :close-on-press-escape="!loading"
      :title="
        changingStatus
          ? '批量' + action + '玩法'
          : bulk
            ? '批量修改单注限额'
            : '玩法配置'
      "
      width="min(460px,94vw)"
      append-to-body
    >
      <el-form label-position="top" :disabled="loading">
        <el-form-item :label="bulk ? '修改范围' : '彩种'"
          ><el-select :model-value="draft.game" @change="changeGame"
            ><el-option v-if="bulk" value="all" label="全部彩种" />
            <el-option
              v-for="g in games"
              :key="g.id"
              :value="g.id"
              :label="g.game" /></el-select
        ></el-form-item>
        <p v-if="changingStatus" class="limit-note">
          将{{ action }}
          <strong>{{ affected }}</strong>
          项玩法，覆盖所选彩种的全部分页，不受关键词和状态筛选影响。赔率、单注限额和彩种开关保持不变。
        </p>
        <p v-else-if="bulk" class="limit-note">
          共
          {{ affected }}
          项已配置玩法，包含停用项和其他分页。留空的限额保持原值，赔率和启停状态不变。实际单注金额仍受全局参数限制。
        </p>
        <el-form-item v-if="!bulk" label="玩法选项"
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
        <el-form-item v-if="!bulk" label="赔率" required
          ><el-input-number
            v-model="draft.odds"
            :min="0.0001"
            :precision="4"
            :controls="false"
            placeholder="请输入赔率"
        /></el-form-item>
        <el-form-item v-if="!changingStatus" label="单注下限"
          ><el-input-number
            v-model="draft.minimum"
            :placeholder="bulk ? '留空不修改' : ''"
            :min="1"
            :max="100000"
            :precision="2"
        /></el-form-item>
        <el-form-item v-if="!changingStatus" label="单注上限"
          ><el-input-number
            v-model="draft.maximum"
            :placeholder="bulk ? '留空不修改' : ''"
            :min="1"
            :max="100000"
            :precision="2"
        /></el-form-item>
        <el-form-item v-if="!bulk" label="状态"
          ><el-radio-group v-model="draft.enabled"
            ><el-radio-button :value="false">停用</el-radio-button
            ><el-radio-button :value="true"
              >启用</el-radio-button
            ></el-radio-group
          ></el-form-item
        >
      </el-form>
      <template #footer
        ><el-button :disabled="loading" @click="editing = false">取消</el-button
        ><el-button
          :type="changingStatus && !draft.enabled ? 'danger' : 'primary'"
          :loading="loading"
          :disabled="bulk && !affected"
          @click="save"
          >{{
            changingStatus
              ? "确认" + action + " " + affected + " 项"
              : bulk
                ? "保存 " + affected + " 项"
                : "保存"
          }}</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
<style scoped>
.rule-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.rule-actions .el-button + .el-button {
  margin-left: 0;
}
.limit-note {
  margin: 0 0 16px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.6;
}
</style>
