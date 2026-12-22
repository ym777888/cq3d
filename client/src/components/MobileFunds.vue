<script setup lang="ts">
/** 会员充提申请与个人记录。提交只创建申请，余额与审核状态始终取自服务端。 */
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { RefreshCw } from "lucide-vue-next";
import { api, syncMember } from "../session";
import { store } from "../store";

type RequestRow = {
  id: string;
  state: "pending" | "approved" | "rejected";
  amount: string;
  remark: string;
  created: string;
  reviewed: string | null;
  note: string;
};
const props = defineProps<{ withdraw: boolean; account: string }>();
const route = useRoute(),
  router = useRouter();
const name = props.withdraw ? "提现" : "充值",
  kind = props.withdraw ? "withdraw" : "deposit";
const statuses = { pending: "待审核", approved: "已通过", rejected: "已拒绝" };
const records = computed(() => route.query.view === "records");
const amount = ref(""),
  remark = ref(""),
  confirming = ref(false),
  busy = ref(false),
  error = ref(""),
  success = ref("");
const items = ref<RequestRow[]>([]),
  more = ref(false),
  loading = ref(false);
/** 整元提现不四舍五入，避免余额含小数时超额冻结。 */
const wholeBalance = computed(() => Math.floor(store.balance));
/** 同步清理键入和粘贴内容。即使过滤后金额未变，也要修正输入框和光标位置。 */
function filterAmount(event: Event) {
  if ((event as InputEvent).isComposing) return;
  const field = event.target as HTMLInputElement;
  const raw = field.value;
  const cursor = field.selectionStart ?? raw.length;
  const digits = raw.replace(/[^0-9]/g, "").replace(/^0+/, "");
  // 不把粘贴的 12.50 误转成 1250，也不静默截断超长金额。
  if (/\d[.．]\d/.test(raw) || digits.length > 13) {
    field.value = amount.value;
    error.value = "请输入最多 13 位的正整数金额";
    return;
  }
  if (raw !== digits) {
    field.value = digits;
    const pos = Math.max(
      0,
      digits.length - raw.slice(cursor).replace(/\D/g, "").length,
    );
    field.setSelectionRange(pos, pos);
  }
  amount.value = digits;
  error.value = "";
}
const invalid = computed(() => {
  if (!/^[1-9]\d{0,12}$/.test(amount.value)) return "请输入正整数金额";
  if (props.withdraw && Number(amount.value) > store.balance)
    return "可用余额不足";
  return "";
});
let key = "";
watch([amount, remark], () => {
  key = "";
  error.value = "";
  confirming.value = false;
});
/** 记录与余额手动刷新，避免误把本地提交结果当成审核结果。 */
async function reload(append = false) {
  if (loading.value) return;
  loading.value = true;
  error.value = "";
  try {
    const result = await api<{ items: RequestRow[]; more: boolean }>(
      "fundRequests",
      "member",
      {
        account: props.account,
        kind,
        before: append ? items.value.at(-1)?.id : undefined,
      },
    );
    items.value = append ? [...items.value, ...result.items] : result.items;
    more.value = result.more;
    if (!append) await syncMember();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
// 离开表单后只更新账户，防止迟到的响应将其他页面切成记录页。
let disposed = false;
onUnmounted(() => {
  disposed = true;
});
onMounted(() => void reload());
watch(records, (show) => {
  confirming.value = false;
  error.value = "";
  if (show) void reload();
  else success.value = "";
});
/** 页签和右上角记录按钮共用切换逻辑，提交中禁止切换。 */
function switchTab(show: boolean) {
  if (busy.value || show === records.value) return;
  router.replace({
    path: route.path,
    query: { ...route.query, view: show ? "records" : undefined },
  });
}
defineExpose({ switchTab });
/** 两步确认。响应丢失时重试沿用同一标识，提交成功后跳转到真实记录。 */
async function submit() {
  if (busy.value || loading.value) return;
  if (invalid.value) {
    error.value = invalid.value;
    return;
  }
  if (!confirming.value) {
    confirming.value = true;
    error.value = "";
    return;
  }
  busy.value = true;
  try {
    if (!key)
      key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
    const result = await api<{ id: string }>("requestFunds", "member", {
      account: props.account,
      kind,
      amount: amount.value,
      remark: remark.value,
      requestKey: key,
    });
    if (disposed) {
      await syncMember();
      return;
    }
    amount.value = "";
    remark.value = "";
    key = "";
    success.value = name + "申请 #" + result.id + " 已提交";
    await router.replace({
      path: route.path,
      query: { ...route.query, view: "records" },
    });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <main class="fund-page">
    <nav class="mb-personal-tabs">
      <button :class="{ active: !records }" @click="switchTab(false)">
        {{ name }}申请
      </button>
      <button :class="{ active: records }" @click="switchTab(true)">
        {{ name }}记录
      </button>
    </nav>
    <section class="wallet">
      <div>
        可用余额<strong>{{ store.balance.toFixed(2) }}</strong>
      </div>
      <div>
        提现冻结<strong>{{ store.frozen.toFixed(2) }}</strong>
      </div>
      <button
        aria-label="刷新余额和记录"
        :disabled="loading || busy"
        @click="reload()"
      >
        <RefreshCw :size="18" />
      </button>
    </section>
    <p v-if="error" role="alert">{{ error }}</p>
    <form v-if="!records" @submit.prevent="submit">
      <fieldset :disabled="busy || confirming">
        <label :for="kind">{{ name }}金额</label>
        <div class="amount">
          <span>¥</span
          ><input
            :id="kind"
            :value="amount"
            inputmode="numeric"
            pattern="[1-9][0-9]{0,12}"
            autocomplete="off"
            placeholder="输入金额"
            @input="filterAmount"
            @compositionend="filterAmount"
          />
          <button
            v-if="withdraw"
            type="button"
            :disabled="wholeBalance < 1"
            @click="amount = String(wholeBalance)"
          >
            全部提现
          </button>
        </div>
        <div v-if="!withdraw" class="quick">
          <button
            v-for="v in [50, 100, 200, 500, 1000, 2000]"
            :key="v"
            type="button"
            :class="{ chosen: Number(amount) === v }"
            @click="amount = String(v)"
          >
            {{ v }}
          </button>
        </div>
        <label for="fund-remark">备注</label>
        <textarea
          id="fund-remark"
          v-model="remark"
          maxlength="200"
          rows="3"
          placeholder="选填，请勿填写密码、银行卡号或验证码"
        ></textarea>
      </fieldset>
      <p class="hint">
        {{
          withdraw
            ? "提交后冻结申请金额，审核通过后扣除，拒绝后退回可用余额。"
            : "客服线下核对收款信息，审核通过后入账。"
        }}
      </p>
      <div v-if="confirming" class="review" role="status">
        确认{{ name }} <b>¥{{ amount }}</b> ？<button
          type="button"
          :disabled="busy"
          @click="confirming = false"
        >
          修改
        </button>
      </div>
      <button type="submit" class="primary" :disabled="busy || loading">
        {{ busy ? "正在提交" : confirming ? "确认提交" : "下一步" }}
      </button>
    </form>
    <section v-else class="history">
      <p v-if="success" class="ok" role="status">{{ success }}</p>
      <article v-for="item in items" :key="item.id">
        <div>
          <strong>¥{{ item.amount }}</strong
          ><span :class="item.state">{{ statuses[item.state] }}</span>
        </div>
        <div>
          申请 #{{ item.id }}<time>{{ item.created }}</time>
        </div>
        <p v-if="item.remark">备注　{{ item.remark }}</p>
        <p v-if="item.reviewed">审核时间　{{ item.reviewed }}</p>
        <p v-if="item.note">审核说明　{{ item.note }}</p>
      </article>
      <p v-if="loading">加载中…</p>
      <button v-else-if="more" @click="reload(true)">加载更多</button>
      <p v-else-if="!items.length && !error">暂无{{ name }}记录</p>
    </section>
  </main>
</template>
<style scoped>
.fund-page {
  max-width: 500px;
  margin: auto;
  background: #f5f5f5;
  min-height: calc(100dvh - 44px);
  color: #333;
  padding-bottom: env(safe-area-inset-bottom);
}
nav,
.wallet,
fieldset,
article {
  background: white;
}
.wallet,
article > div,
.amount,
.review {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.wallet {
  padding: 18px;
  margin-bottom: 10px;
  color: #777;
  gap: 8px;
  flex-wrap: wrap;
}
.wallet strong {
  display: block;
  font-size: 20px;
  color: #333;
  margin-top: 6px;
}
.wallet button,
.amount button,
.review button,
.pending,
[role="alert"],
.rejected {
  color: #b42110;
}
.wallet button {
  padding: 10px;
}
fieldset {
  border: 0;
  padding: 18px;
  margin: 0;
  min-width: 0;
}
label {
  display: block;
  font-size: 15px;
}
.amount {
  border-bottom: 1px solid #eee;
  margin: 8px 0 18px;
  font-size: 25px;
}
.amount input {
  flex: 1;
  min-width: 0;
  border: none;
  height: 52px;
  padding: 0 8px;
  font-size: 28px;
  background: white;
  color: #222;
}
.amount button {
  font-size: 14px;
}
.quick {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 22px;
}
.quick button {
  border: 1px solid #ddd;
  border-radius: 5px;
  height: 39px;
  font-size: 16px;
}
.quick .chosen {
  color: #b42110;
  border-color: currentColor;
  background: #fff6f4;
}
textarea {
  display: block;
  width: 100%;
  font-size: 14px;
  border: 1px solid #eee;
  resize: vertical;
  padding: 10px;
  margin-top: 10px;
}
.hint,
p[role="alert"],
.review {
  margin: 12px 18px;
  line-height: 1.6;
}
.hint {
  color: #777;
  font-size: 13px;
}
form .primary {
  display: block;
  width: calc(100% - 36px);
  margin: 18px auto;
  height: 44px;
  border-radius: 24px;
  font-size: 16px;
}
.history {
  color: #777;
  text-align: center;
}
article {
  padding: 14px 18px;
  text-align: left;
  font-size: 13px;
  margin-bottom: 9px;
  overflow-wrap: anywhere;
}
article p {
  margin: 8px 0 0;
}
article > div:first-child {
  margin-bottom: 10px;
  font-size: 15px;
  color: #333;
}
article strong {
  font-size: 19px;
}
.approved,
.ok {
  color: #16803c;
}
.history button {
  padding: 12px;
}
</style>
