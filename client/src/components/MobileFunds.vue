<script setup lang="ts">
/** 会员充提申请与个人记录。提交只创建申请，余额与审核状态始终取自服务端。 */
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { RefreshCw } from "lucide-vue-next";
import { api, syncMember } from "../session";
import { store } from "../store";

type RequestRow = {
  id: string;
  channelName: string | null;
  paymentOrder: string | null;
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
type Channel = {
  code: string;
  name: string;
  icon: "" | "wechat" | "alipay";
  rules: { min: string; max: string; tiers: string; allowCustom: boolean };
};
const channels = ref<Channel[]>([]),
  channel = ref("");
const selected = computed(() =>
  channels.value.find((item) => item.code === channel.value),
);
const rules = computed(() => selected.value?.rules);
const tiers = computed(
  () => rules.value?.tiers.split(",").filter(Boolean) ?? [],
);
const editable = computed(() => props.withdraw || !!rules.value?.allowCustom);
/** 切换通道不沿用上个通道的手输金额，刷新后也要移除已失效的档位。 */
watch(channel, () => {
  amount.value = "";
});
watch(tiers, (values) => {
  if (!editable.value && !values.includes(amount.value)) amount.value = "";
});
const invalid = computed(() => {
  if (!props.withdraw && !selected.value) return "请选择充值通道";
  if (!editable.value && !tiers.value.includes(amount.value))
    return "请选择充值档位";
  const { min, max } = rules.value ?? {};
  if (!/^[1-9]\d{0,12}$/.test(amount.value)) return "请输入正整数金额";
  if (min && Number(amount.value) < Number(min))
    return `该通道最低充值金额为 ${min} 元，请修改金额`;
  if (max && Number(amount.value) > Number(max))
    return `该通道最高充值金额为 ${max} 元，请修改金额`;
  if (props.withdraw && Number(amount.value) > store.balance)
    return "可用余额不足";
  return "";
});
let key = "";
watch([amount, remark, channel], () => {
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
    if (!props.withdraw && !append) {
      confirming.value = false;
      channels.value = await api<Channel[]>("paymentChannels", "member");
      if (!selected.value) channel.value = channels.value[0]?.code || "";
    }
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
const waitDialog = ref<HTMLDialogElement>();
const seconds = ref(0);
let timer: number | undefined;
let paymentRequest: AbortController | undefined;

/** 在线下单最多等待 30 秒。用截止时间计算剩余秒数，避免切到后台后倒计时变慢。 */
function startWaiting() {
  const request = new AbortController();
  paymentRequest = request;
  const deadline = Date.now() + 30000;
  seconds.value = 30;
  waitDialog.value?.showModal();
  timer = window.setInterval(() => {
    seconds.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    // 仅终止客户端等待，服务器可能已经创建了订单。
    if (!seconds.value) request.abort();
  }, 1000);
  return request.signal;
}

/** 成功、失败和离开页面时均释放计时器，跳转前同步关闭弹窗。 */
function stopWaiting() {
  window.clearInterval(timer);
  timer = undefined;
  paymentRequest = undefined;
  waitDialog.value?.close();
}

// 离开表单后禁止迟到的响应触发支付跳转。
let disposed = false;
onUnmounted(() => {
  disposed = true;
  paymentRequest?.abort();
  stopWaiting();
});
onMounted(() => void reload());
watch(records, (show) => {
  confirming.value = false;
  error.value = "";
  if (show) void reload();
  else {
    success.value = "";
    if (!props.withdraw) void reload();
  }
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
/** 充值校验通过后直接提交，只有提现需要再确认。在线充值每次主动提交都新建订单。 */
async function submit() {
  if (busy.value || loading.value) return;
  if (invalid.value) {
    error.value = invalid.value;
    return;
  }
  if (props.withdraw && !confirming.value) {
    confirming.value = true;
    error.value = "";
    return;
  }
  busy.value = true;
  error.value = "";
  const online = !props.withdraw && channel.value !== "offline";
  let signal: AbortSignal | undefined;
  try {
    if (online) signal = startWaiting();
    if (!key || online)
      key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
    const result = await api<{ id: string; paymentUrl?: string }>(
      "requestFunds",
      "member",
      {
        account: props.account,
        kind,
        amount: amount.value,
        remark: remark.value,
        requestKey: key,
        channel: props.withdraw ? undefined : channel.value,
      },
      signal,
    );
    signal?.throwIfAborted();
    if (disposed) {
      await syncMember();
      return;
    }
    if (result.paymentUrl) {
      const url = new URL(result.paymentUrl);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error("支付页面地址无效");
      stopWaiting();
      window.location.assign(result.paymentUrl);
      // 离开前清空已提交金额，避免跳转期间或从收银台返回时重复下单。
      amount.value = "";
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
    if (!disposed)
      error.value = signal?.aborted
        ? "等待支付超时，请先查看充值记录，避免重复提交。"
        : (e as Error).message;
  } finally {
    if (paymentRequest) stopWaiting();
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
        <template v-if="!withdraw">
          <label>充值通道</label>
          <div v-if="channels.length" class="quick channels">
            <button
              v-for="item in channels"
              :key="item.code"
              type="button"
              :class="{ chosen: channel === item.code }"
              :aria-pressed="channel === item.code"
              @click="channel = item.code"
            >
              <img
                v-if="item.icon"
                :src="'/pay-' + item.icon + '.svg'"
                width="22"
                height="22"
                :alt="item.icon === 'wechat' ? '微信' : '支付宝'"
              />
              <span>{{ item.name }}</span>
            </button>
          </div>
          <p v-else class="hint">
            {{ loading ? "正在加载…" : "暂无可用充值通道" }}
          </p>
        </template>
        <label :for="editable ? kind : undefined">{{ name }}金额</label>
        <p v-if="rules && (rules.min || rules.max)" class="limits">
          <span v-if="rules.min">最低 {{ rules.min }} 元</span>
          <span v-if="rules.max">最高 {{ rules.max }} 元</span>
        </p>
        <div v-if="editable" class="amount">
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
        <div v-if="!withdraw && tiers.length" class="quick tiers">
          <button
            v-for="v in tiers"
            :key="v"
            type="button"
            :class="{ chosen: amount === v }"
            :aria-pressed="amount === v"
            @click="amount = v"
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
          :placeholder="withdraw ? undefined : '选填，请勿填写密码、银行卡号或验证码'"
        ></textarea>
      </fieldset>
      <p class="hint">
        {{
          withdraw
            ? "提交后冻结申请金额，审核通过后扣除，拒绝后退回可用余额。"
            : channel && channel !== "offline"
              ? "点击下一步将直接前往支付页面，到账结果请在充值记录中查看。"
              : channel
                ? "客服线下核对收款信息，审核通过后入账。"
                : ""
        }}
      </p>
      <div v-if="confirming" class="review" role="status">
        确认{{ selected?.name || name }} <b>¥{{ amount }}</b> ？<button
          type="button"
          :disabled="busy"
          @click="confirming = false"
        >
          修改
        </button>
      </div>
      <button
        type="submit"
        class="primary"
        :disabled="busy || loading || (!withdraw && !selected)"
      >
        {{ busy ? "正在提交" : confirming ? "确认提交" : "下一步" }}
      </button>
    </form>
    <section v-else class="history">
      <p v-if="success" class="ok" role="status">{{ success }}</p>
      <article v-for="item in items" :key="item.id">
        <div>
          <strong>¥{{ item.amount }}</strong
          ><span :class="item.state">{{
            item.paymentOrder
              ? item.state === "pending"
                ? "待支付"
                : "已到账"
              : statuses[item.state]
          }}</span>
        </div>
        <div>
          申请 #{{ item.id }}<time>{{ item.created }}</time>
        </div>
        <p v-if="item.paymentOrder">
          {{ item.channelName }}　{{ item.paymentOrder }}
        </p>
        <p v-if="item.remark">备注　{{ item.remark }}</p>
        <p v-if="item.reviewed">
          {{ item.paymentOrder ? "到账" : "审核" }}时间　{{ item.reviewed }}
        </p>
        <p v-if="item.note">审核说明　{{ item.note }}</p>
      </article>
      <p v-if="loading">加载中…</p>
      <button v-else-if="more" @click="reload(true)">加载更多</button>
      <p v-else-if="!items.length && !error">暂无{{ name }}记录</p>
    </section>
    <dialog
      v-if="!withdraw"
      ref="waitDialog"
      aria-labelledby="waiting-title"
      class="payment-wait"
      @cancel.prevent
    >
      <strong id="waiting-title">等待支付</strong>
      <div role="timer">{{ seconds }}<span> 秒</span></div>
      <p>正在获取支付链接，请勿重复提交</p>
    </dialog>
  </main>
</template>
<style scoped>
.payment-wait {
  margin: auto;
  width: min(310px, 86vw);
  box-sizing: border-box;
  padding: 24px 16px;
  border: 0;
  border-radius: 12px;
  background: white;
  color: #333;
  text-align: center;
  font-size: 17px;
}
.payment-wait::backdrop {
  background: #0008;
}
.payment-wait [role="timer"] {
  margin: 12px 0;
  color: #b42110;
  font-size: 36px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.payment-wait span {
  font-size: 15px;
}
.payment-wait p {
  margin: 0;
  font-size: 14px;
  color: #777;
}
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
.limits {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  margin: 6px 0;
  font-size: 13px;
  color: #777;
}
.tiers {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 10px;
}
.tiers button {
  overflow-wrap: anywhere;
  min-height: 39px;
  height: auto;
}
.channels {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: 10px;
}
.channels img {
  flex: none;
}
.channels button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: auto;
  min-height: 39px;
  padding: 8px;
  overflow-wrap: anywhere;
  font-size: 14px;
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
