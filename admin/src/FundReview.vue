<script setup>
/** 充提审核只确认线下结果。申请人和金额取自会员原始记录，不能由审核表单改写。 */
import { ref, onMounted } from "vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";

const types = { deposit: "充值", withdraw: "提现" };
const statuses = { pending: "待审核", approved: "已通过", rejected: "已拒绝" };
const kind = ref(""),
  state = ref("pending"),
  login = ref("");
const requests = ref([]),
  more = ref(false),
  loading = ref(false),
  saving = ref(false);
const selected = ref(null),
  note = ref(""),
  decision = ref(""),
  dialog = ref(false);
let sequence = 0;
/** 按申请编号向前翻页，筛选变化后忽略旧响应。 */
async function load(append = false) {
  const seq = ++sequence;
  loading.value = true;
  if (!append) {
    requests.value = [];
    more.value = false;
  }
  try {
    const result = await operatorApi("fundRequests", {
      kind: kind.value,
      state: state.value,
      login: login.value.trim(),
      before: append ? requests.value.at(-1)?.id : undefined,
    });
    if (seq !== sequence) return;
    requests.value = append
      ? [...requests.value, ...result.items]
      : result.items;
    more.value = result.more;
  } catch (e) {
    if (seq === sequence) ElMessage.error(e.message);
  } finally {
    if (seq === sequence) loading.value = false;
  }
}
onMounted(() => load());
function open(row, value) {
  selected.value = row;
  decision.value = value;
  note.value = "";
  dialog.value = true;
}
/** 只提交一次决定。并发审核冲突时刷新当前列表。 */
async function review() {
  if (saving.value) return;
  if (decision.value === "rejected" && !note.value.trim())
    return ElMessage.warning("请填写拒绝原因");
  saving.value = true;
  try {
    await operatorApi("reviewFunds", {
      id: selected.value.id,
      state: decision.value,
      note: note.value.trim(),
    });
    dialog.value = false;
    ElMessage.success("审核完成");
  } catch (e) {
    ElMessage.error(e.message);
    if (e.status === 409) dialog.value = false;
  } finally {
    saving.value = false;
    if (!dialog.value) await load();
  }
}
</script>
<template>
  <section>
    <div class="heading">
      <h2>充提审核</h2>
      <el-button :loading="loading" @click="load()">刷新</el-button>
    </div>
    <div class="filters">
      <el-input
        v-model="login"
        maxlength="32"
        placeholder="会员账号"
        clearable
        @keyup.enter="load()"
        @clear="load()"
      />
      <el-select
        v-model="kind"
        aria-label="申请类型"
        placeholder="全部类型"
        @change="load()"
      >
        <el-option label="全部类型" value="" /><el-option
          v-for="(label, key) in types"
          :key="key"
          :label="label"
          :value="key"
        />
      </el-select>
      <el-select
        v-model="state"
        aria-label="审核状态"
        placeholder="全部状态"
        @change="load()"
      >
        <el-option label="全部状态" value="" /><el-option
          v-for="(label, key) in statuses"
          :key="key"
          :label="
            key === 'pending'
              ? '待审核 / 待支付'
              : key === 'approved'
                ? '已通过 / 已到账'
                : label
          "
          :value="key"
        />
      </el-select>
      <el-button type="primary" @click="load()">查询</el-button>
    </div>
    <el-table
      :data="requests"
      row-key="id"
      :empty-text="loading ? '正在加载' : '暂无申请'"
    >
      <el-table-column prop="id" label="申请号" width="90" />
      <el-table-column prop="created" label="申请时间" width="176" />
      <el-table-column prop="login" label="会员账号" min-width="124" />
      <el-table-column label="类型" width="75"
        ><template #default="{ row }">{{
          types[row.kind]
        }}</template></el-table-column
      >
      <el-table-column
        prop="amount"
        label="金额"
        min-width="115"
        align="right"
      />
      <el-table-column label="状态" width="98"
        ><template #default="{ row }"
          ><el-tag
            :type="
              row.state === 'pending'
                ? 'warning'
                : row.state === 'approved'
                  ? 'success'
                  : 'danger'
            "
            >{{
              row.paymentOrder
                ? row.state === "pending"
                  ? "待支付"
                  : "已到账"
                : statuses[row.state]
            }}</el-tag
          ></template
        ></el-table-column
      >
      <el-table-column label="充值通道" min-width="140"
        ><template #default="{ row }">{{
          row.channelName || (row.kind === "deposit" ? "线下充值" : "—")
        }}</template></el-table-column
      >
      <el-table-column prop="paymentOrder" label="支付订单号" min-width="210" />
      <el-table-column prop="trade" label="交易流水号" min-width="180" />
      <el-table-column prop="remark" label="会员备注" min-width="155" />
      <el-table-column prop="reviewer" label="审核人" width="112" />
      <el-table-column prop="reviewed" label="审核时间" width="176" />
      <el-table-column prop="note" label="审核说明" min-width="155" />
      <el-table-column fixed="right" label="操作" width="132" align="center">
        <template #default="{ row }">
          <span v-if="row.paymentOrder">系统处理</span
          ><template v-else-if="row.state === 'pending'">
            <el-button link type="primary" @click="open(row, 'approved')"
              >通过</el-button
            >
            <el-button link type="danger" @click="open(row, 'rejected')"
              >拒绝</el-button
            > </template
          ><span v-else>已审核</span>
        </template>
      </el-table-column>
    </el-table>
    <el-button v-if="more" class="more" :loading="loading" @click="load(true)"
      >加载更多</el-button
    >
    <el-dialog
      v-model="dialog"
      width="min(440px,94vw)"
      :title="
        (decision === 'approved' ? '通过' : '拒绝') +
        types[selected?.kind] +
        '申请 #' +
        selected?.id
      "
      :close-on-click-modal="false"
      :show-close="!saving"
      :close-on-press-escape="!saving"
    >
      <template v-if="selected">
        <p class="summary">
          {{ selected.login }}　<strong
            >{{ types[selected.kind] }} {{ selected.amount }}</strong
          >
        </p>
        <p v-if="selected.remark" class="summary">
          会员备注　{{ selected.remark }}
        </p>
        <p v-if="decision === 'approved'">
          {{
            selected.kind === "deposit"
              ? "请确认已线下收款，通过后将增加会员可用余额。"
              : "请确认已线下付款，通过后将扣除冻结金额。"
          }}
        </p>
        <p v-else-if="selected.kind === 'withdraw'">
          拒绝后冻结金额将退回会员可用余额。
        </p>
        <el-input
          v-model="note"
          type="textarea"
          :rows="3"
          :disabled="saving"
          :maxlength="200"
          show-word-limit
          :placeholder="
            decision === 'rejected'
              ? '拒绝原因（必填，会员可见）'
              : '审核说明（选填，会员可见）'
          "
        />
      </template>
      <template #footer>
        <el-button :disabled="saving" @click="dialog = false">取消</el-button>
        <el-button
          :loading="saving"
          :type="decision === 'approved' ? 'primary' : 'danger'"
          @click="review"
          >{{ decision === "approved" ? "确认通过" : "确认拒绝" }}</el-button
        >
      </template>
    </el-dialog>
  </section>
</template>
<style scoped>
.more {
  display: block;
  margin: 16px auto 0;
}
.summary {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.summary strong {
  color: var(--el-color-primary);
}
</style>
