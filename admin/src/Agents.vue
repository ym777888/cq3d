<script setup>
/** 代理管理区复用全局管理员会话，每个接口仍由服务端校验权限。 */
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { Plus } from "@element-plus/icons-vue";
import { operatorApi as api } from "./operator";
const agents = ref([]),
  draft = ref({}),
  dialog = ref(false),
  busy = ref(false),
  ready = ref(false);
async function run(task) {
  if (busy.value) return;
  busy.value = true;
  try {
    await task();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}
/** 由外层统一校验管理员会话。 */
async function load() {
  agents.value = (await api("agents")).agents;
  ready.value = true;
}
function open(row) {
  draft.value = row
    ? {
        id: row.id,
        login: row.login,
        percent: row.rate / 100,
        enabled: !!row.enabled,
      }
    : { login: "", password: "", percent: null };
  dialog.value = true;
}
async function save() {
  const d = draft.value;
  if (d.percent == null) throw Error("请设置分成比例");
  await api(d.id ? "update" : "create", {
    ...d,
    rate: Math.round(d.percent * 100),
  });
  dialog.value = false;
  draft.value = {};
  ElMessage.success(d.id ? "代理设置已更新" : "代理已开通，邀请码已生成");
  await load();
}
async function copy(code) {
  await navigator.clipboard.writeText(code);
  ElMessage.success("邀请码已复制");
}
onMounted(() => run(load));
</script>
<template>
  <section>
    <div class="row">
      <h2>代理管理</h2>
      <div>
        <el-button type="primary" :icon="Plus" @click="open()"
          >创建代理</el-button
        >
      </div>
    </div>
    <el-button v-if="!ready" :loading="busy" @click="run(load)"
      >连接服务端</el-button
    >
    <template v-else>
      <el-table :data="agents" empty-text="尚未创建代理">
        <el-table-column prop="login" label="代理账号" min-width="140" />
        <el-table-column prop="ageDays" label="账号时长" min-width="104">
          <template #default="{ row }">{{
            row.ageDays == null ? "—" : row.ageDays + " 天"
          }}</template>
        </el-table-column>
        <el-table-column label="邀请码" min-width="190"
          ><template #default="{ row }"
            >{{ row.code }}
            <el-button link type="primary" @click="run(() => copy(row.code))"
              >复制</el-button
            ></template
          ></el-table-column
        >
        <el-table-column prop="users" label="绑定会员" min-width="92" />
        <el-table-column label="比例" min-width="90"
          ><template #default="{ row }"
            >{{ (row.rate / 100).toFixed(2) }}%</template
          ></el-table-column
        >
        <el-table-column label="状态"
          ><template #default="{ row }">{{
            row.enabled ? "启用" : "停用"
          }}</template></el-table-column
        >
        <el-table-column label="操作" fixed="right"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="open(row)"
              >编辑</el-button
            ></template
          ></el-table-column
        > </el-table
      ><el-button @click="run(load)">刷新列表</el-button></template
    >
    <el-dialog
      v-model="dialog"
      :title="draft.id ? '编辑代理' : '创建代理'"
      width="min(450px,94vw)"
      @closed="draft = {}"
    >
      <el-form label-position="top"
        ><el-form-item label="代理账号"
          ><el-input
            v-model.trim="draft.login"
            :disabled="!!draft.id"
            placeholder="4–32 位字母、数字或下划线"
        /></el-form-item>
        <el-form-item v-if="!draft.id" label="初始密码"
          ><el-input
            v-model="draft.password"
            autocomplete="new-password"
            type="password"
            show-password
            placeholder="至少 8 位"
        /></el-form-item>
        <el-form-item label="分成比例 (%)"
          ><el-input-number
            v-model="draft.percent"
            :min="0"
            :max="100"
            :precision="2"
        /></el-form-item>
        <el-form-item v-if="draft.id" label="状态"
          ><el-select v-model="draft.enabled"
            ><el-option label="启用" :value="true" /><el-option
              label="停用"
              :value="false" /></el-select
        ></el-form-item>
      </el-form>
      <template #footer
        ><el-button @click="dialog = false">取消</el-button
        ><el-button type="primary" :loading="busy" @click="run(save)">{{
          draft.id ? "保存" : "创建并生成邀请码"
        }}</el-button></template
      ></el-dialog
    >
  </section>
</template>
<style scoped>
p {
  color: #64758e;
  line-height: 1.8;
}
.el-table {
  margin-bottom: 20px;
}
</style>
