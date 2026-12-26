<script setup>
/** 全局常量按键管理。列表仅展示预览，编辑前单独读取正文和最新版本。 */
import { computed, onMounted, ref, watch } from "vue";
import { Plus } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";

const emit = defineEmits(["rename"]);
const items = ref([]),
  tag = ref(""),
  search = ref(""),
  page = ref(1);
const loading = ref(false),
  saving = ref(false),
  dialog = ref(false),
  form = ref({});
const tags = computed(() => [...new Set(items.value.map((row) => row.tag))]);
const filtered = computed(() =>
  items.value.filter(
    (row) =>
      (!tag.value || tag.value === row.tag) &&
      [row.key, row.name, row.remark].some((v) =>
        v.toLowerCase().includes(search.value.trim().toLowerCase()),
      ),
  ),
);
watch([search, tag], () => (page.value = 1));
const size = computed(() => new Blob([form.value.value ?? ""]).size);
/** 预览回调根地址，不把粘贴的会员页面路径或参数带到通知地址中。 */
const callbackOrigin = computed(() => {
  if (form.value.key !== "payment.callbackUrl" || !form.value.value) return "";
  try {
    const url = new URL(form.value.value);
    if (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.origin;
  } catch {
    /* 等待填写完整网址 */
  }
  return "";
});
const money = computed(() =>
  [
    "bet.min",
    "bet.max",
    "bet.round",
    "withdraw.min",
    "withdraw.max",
    "withdraw.daily",
  ].includes(form.value.key),
);

/** 独立加载配置，避免刷新会员和流水等运营数据。 */
async function load() {
  loading.value = true;
  try {
    items.value = await operatorApi("parameters");
    if (!tags.value.includes(tag.value)) tag.value = "";
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
/** 不用列表中被截断的值初始化表单。 */
async function edit(row) {
  loading.value = true;
  try {
    form.value = row
      ? await operatorApi("parameters", { key: row.key })
      : {
          key: "",
          name: "",
          tag: tag.value,
          value: "",
          remark: "",
          revision: 0,
        };
    dialog.value = true;
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
/** 更新使用读取时的版本，冲突或校验失败时保留输入。 */
async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    await operatorApi("saveParameter", form.value);
    if (form.value.key === "platform.name")
      emit("rename", form.value.value.trim());
    dialog.value = false;
    ElMessage.success("参数已保存");
    if (tag.value && tag.value !== form.value.tag) tag.value = "";
    await load();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <section>
    <div class="heading">
      <h2>参数配置</h2>
      <el-button type="primary" :icon="Plus" :disabled="loading" @click="edit()"
        >新增参数</el-button
      >
    </div>
    <div class="filters">
      <el-input v-model="search" clearable placeholder="参数名称、键或备注" />
      <el-select v-model="tag" placeholder="全部分组" clearable filterable
        ><el-option v-for="t in tags" :key="t" :label="t" :value="t"
      /></el-select>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </div>
    <el-table
      v-loading="loading"
      :data="filtered.slice((page - 1) * 20, page * 20)"
      row-key="key"
      stripe
      empty-text="暂无参数"
    >
      <el-table-column label="分组" width="105" show-overflow-tooltip
        ><template #default="{ row }"
          ><el-tag>{{ row.tag }}</el-tag></template
        ></el-table-column
      >
      <el-table-column
        label="参数名称"
        prop="name"
        min-width="122"
        show-overflow-tooltip
      />
      <el-table-column
        label="参数键"
        prop="key"
        min-width="155"
        show-overflow-tooltip
      />
      <el-table-column label="参数值" min-width="165" show-overflow-tooltip
        ><template #default="{ row }">{{
          row.size ? row.preview + (row.size > 80 ? "…" : "") : "—"
        }}</template></el-table-column
      >
      <el-table-column
        label="备注"
        prop="remark"
        min-width="200"
        show-overflow-tooltip
      />
      <el-table-column label="操作" width="80" fixed="right"
        ><template #default="{ row }"
          ><el-button link type="primary" @click="edit(row)"
            >编辑</el-button
          ></template
        ></el-table-column
      >
    </el-table>
    <el-pagination
      v-if="filtered.length > 20"
      v-model:current-page="page"
      :total="filtered.length"
      :page-size="20"
      layout="total, prev, pager, next"
    />
    <el-dialog
      v-model="dialog"
      :title="form.revision ? '编辑参数' : '新增参数'"
      width="min(660px,94vw)"
      :close-on-click-modal="false"
      :show-close="!saving"
      :close-on-press-escape="!saving"
      destroy-on-close
    >
      <el-form label-width="86px" @submit.prevent>
        <el-form-item label="参数名称" required
          ><el-input v-model="form.name" maxlength="64"
        /></el-form-item>
        <el-form-item label="参数键" required
          ><el-input
            v-model="form.key"
            :disabled="!!form.revision"
            maxlength="80"
            placeholder="字母开头，支持数字、点、横线和下划线"
        /></el-form-item>
        <el-form-item label="分组标签" required
          ><el-select
            v-model="form.tag"
            filterable
            allow-create
            default-first-option
            placeholder="选择或输入新分组后回车"
            ><el-option
              v-for="t in tags"
              :key="t"
              :label="t"
              :value="t" /></el-select
        ></el-form-item>
        <el-form-item label="参数值">
          <el-input
            v-if="money"
            v-model="form.value"
            inputmode="decimal"
            :placeholder="
              ['withdraw.daily', 'bet.round'].includes(form.key)
                ? '留空不限'
                : '最多两位小数'
            "
            ><template #append>元</template></el-input
          >
          <template v-else-if="form.key === 'payment.callbackUrl'">
            <el-input
              v-model.trim="form.value"
              maxlength="2048"
              placeholder="https://会员站点域名"
            />
            <div class="callback-tip">
              所有在线通道共用，留空暂停新在线充值。站点需代理 /api。
              <template v-if="callbackOrigin">
                <div>异步通知　{{ callbackOrigin }}/api/pay/wutong/notify</div>
                <div>页面回跳　{{ callbackOrigin }}/api/pay/wutong/return</div>
              </template>
            </div>
          </template>
          <el-input
            v-else-if="
              [
                'platform.name',
                'platform.line',
                'platform.serviceUrl',
              ].includes(form.key)
            "
            v-model="form.value"
            :maxlength="form.key === 'platform.serviceUrl' ? 2048 : 40"
          />
          <template v-else
            ><el-input
              v-model="form.value"
              type="textarea"
              :rows="9"
              resize="vertical"
            /><small>{{ size.toLocaleString() }} 字节 / 4 MiB</small></template
          >
        </el-form-item>
        <el-form-item label="备注"
          ><el-input
            v-model="form.remark"
            type="textarea"
            :rows="2"
            maxlength="500"
            show-word-limit
        /></el-form-item>
      </el-form>
      <template #footer
        ><el-button :disabled="saving" @click="dialog = false">取消</el-button
        ><el-button
          type="primary"
          :loading="saving"
          :disabled="size > 4194304"
          @click="save"
          >保存</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>
<style scoped>
.callback-tip {
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.7;
  margin-top: 6px;
  overflow-wrap: anywhere;
  min-width: 0;
}
</style>
