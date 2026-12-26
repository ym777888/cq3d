<script setup>
/** 充值通道开关与接入配置。切换开关只传当前修订号，编辑时单独读取明文密钥。 */
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";

const icons = [
  { value: "", label: "无" },
  { value: "wechat", label: "微信" },
  { value: "alipay", label: "支付宝" },
];
const copied = ref(null),
  pasteHint = ref("");
const items = ref([]),
  busy = ref(false),
  dialog = ref(false),
  form = ref({});
async function load() {
  busy.value = true;
  try {
    items.value = await operatorApi("paymentChannels");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}
onMounted(load);
/** 新增时分配独立编号，取消或关闭表单不创建通道。 */
function createChannel() {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  form.value = {
    code: "wutong_" + suffix,
    revision: 0,
    adminName: "",
    name: "",
    icon: "",
    enabled: false,
    product: "会员充值",
    rules: {
      min: "",
      max: "",
      tiers: "50,100,200,500,1000,2000",
      allowCustom: true,
    },
  };
  pasteHint.value = "";
  dialog.value = true;
}

/** 页内只记已保存的来源和版本，密钥不会进入系统剪贴板或浏览器存储。 */
function copyChannel() {
  const { code, revision } = form.value;
  const source = items.value.find((item) => item.code === code);
  copied.value = { code, revision, adminName: source.adminName };
  pasteHint.value = "";
  ElMessage.success("已复制通道的保存版本，可在其他通道中粘贴");
}

/** 打开已有通道时读取最新配置，保留本页已复制的来源。 */
async function edit(row) {
  if (busy.value) return;
  busy.value = true;
  try {
    const config = await operatorApi("paymentChannels", { code: row.code });
    form.value = { product: "会员充值", ...config };
    pasteHint.value = "";
    dialog.value = true;
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}

/** 粘贴只预填当前表单。保留目标身份、后台名称和启用状态，跨类型复制展示信息和充值规则。 */
async function pasteChannel() {
  const target = form.value;
  if (busy.value || !copied.value || copied.value.code === target.code) return;
  busy.value = true;
  try {
    const source = await operatorApi("paymentChannels", {
      code: copied.value.code,
    });
    if (source.revision !== copied.value.revision) {
      copied.value = null;
      return ElMessage.warning("来源通道已更新，请重新复制");
    }
    if (target.revision === 0 && !target.adminName)
      target.adminName = source.adminName.slice(0, 36) + " 副本";
    const full =
      target.code !== "offline" &&
      source.code !== "offline" &&
      source.configured;
    target.rules = { ...source.rules };
    const fields = ["name", "icon"];
    if (full) fields.push("gateway", "merchant", "bank", "secret", "product");
    for (const field of fields) target[field] = source[field];
    pasteHint.value =
      "来自「" +
      source.adminName +
      "」" +
      (full
        ? "，已填入客户端名称、图标、充值规则及接入信息（含 API Key）。"
        : "，仅复制客户端名称、图标和充值规则。") +
      "保存后生效。";
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}
/** 保存成功后从后台重新读取实际生效状态。 */
async function save(input) {
  if (busy.value) return;
  busy.value = true;
  try {
    await operatorApi("savePaymentChannel", input);
    dialog.value = false;
    ElMessage.success("支付通道已更新");
    await load();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section>
    <div class="heading">
      <h2>支付通道管理</h2>
      <div class="actions">
        <el-button type="primary" :disabled="busy" @click="createChannel"
          >新增通道</el-button
        >
        <el-button :loading="busy" @click="load">刷新</el-button>
      </div>
    </div>
    <el-table :data="items" row-key="code">
      <el-table-column label="支付通道" prop="adminName" min-width="165" />
      <el-table-column label="客户端名称" min-width="155">
        <template #default="{ row }">
          <span class="channel-label"
            ><img
              v-if="row.icon"
              :src="'/pay-' + row.icon + '.svg'"
              :alt="row.icon === 'wechat' ? '微信' : '支付宝'"
              width="22"
              height="22"
            />{{ row.name }}</span
          >
        </template>
      </el-table-column>
      <el-table-column label="商户号" prop="merchant" min-width="120" />
      <el-table-column label="渠道编码" prop="bank" min-width="110" />
      <el-table-column label="接入信息" width="108"
        ><template #default="{ row }">{{
          row.code === "offline"
            ? "无需配置"
            : row.configured
              ? "已配置"
              : "未配置"
        }}</template></el-table-column
      >
      <el-table-column label="启用" width="105"
        ><template #default="{ row }">
          <el-switch
            :aria-label="row.adminName"
            :disabled="
              busy ||
              (row.code !== 'offline' && !row.configured && !row.enabled)
            "
            :model-value="row.enabled"
            @change="
              (enabled) =>
                save({ code: row.code, revision: row.revision, enabled })
            "
          /> </template
      ></el-table-column>
      <el-table-column label="操作" fixed="right" width="90">
        <template #default="{ row }">
          <el-button link type="primary" :disabled="busy" @click="edit(row)"
            >配置</el-button
          >
        </template>
      </el-table-column>
    </el-table>
    <p class="tip">
      关闭后会员无法新建该通道的充值申请，已提交的订单仍可到账。
    </p>
    <el-dialog
      v-model="dialog"
      :title="form.revision === 0 ? '新增通道' : '配置支付通道'"
      width="min(540px,94vw)"
      :close-on-click-modal="false"
      :show-close="!busy"
      :close-on-press-escape="!busy"
      @closed="form = {}"
    >
      <div class="actions transfer">
        <el-button v-if="form.revision" :disabled="busy" @click="copyChannel"
          >复制</el-button
        >
        <el-button
          :disabled="busy || !copied || copied.code === form.code"
          @click="pasteChannel"
          >粘贴</el-button
        >
        <span v-if="copied" class="tip">已复制「{{ copied.adminName }}」</span>
        <el-button
          v-if="copied"
          link
          type="primary"
          :disabled="busy"
          @click="copied = null"
          >清除</el-button
        >
      </div>
      <p v-if="pasteHint" class="tip">{{ pasteHint }}</p>
      <el-form label-width="100px" :disabled="busy" @submit.prevent>
        <el-form-item label="支付通道名称">
          <el-input
            v-model.trim="form.adminName"
            maxlength="40"
            placeholder="仅后台显示"
          />
        </el-form-item>
        <el-form-item label="客户端名称"
          ><el-input v-model.trim="form.name" maxlength="40"
        /></el-form-item>
        <el-form-item label="通道图标">
          <el-radio-group v-model="form.icon" aria-label="通道图标">
            <el-radio
              v-for="icon in icons"
              :key="icon.value"
              :value="icon.value"
            >
              <span class="channel-label"
                ><img
                  v-if="icon.value"
                  :src="'/pay-' + icon.value + '.svg'"
                  alt=""
                  width="21"
                  height="21"
                />{{ icon.label }}</span
              >
            </el-radio>
          </el-radio-group>
        </el-form-item>
        <template v-if="form.rules">
          <el-form-item label="最小金额">
            <el-input
              v-model.trim="form.rules.min"
              inputmode="numeric"
              placeholder="正整数，留空不限"
              ><template #append>元</template></el-input
            >
          </el-form-item>
          <el-form-item label="最大金额">
            <el-input
              v-model.trim="form.rules.max"
              inputmode="numeric"
              placeholder="正整数，留空不限"
              ><template #append>元</template></el-input
            >
          </el-form-item>
          <el-form-item label="充值档位">
            <el-input
              v-model.trim="form.rules.tiers"
              placeholder="100,500,1000"
            />
            <span class="tip"
              >单位为元，多个档位用英文逗号分隔，如 100,500,1000</span
            >
          </el-form-item>
          <el-form-item label="允许自定义金额" label-width="126px">
            <el-switch
              v-model="form.rules.allowCustom"
              aria-label="允许自定义金额"
            />
          </el-form-item>
        </template>
        <template v-if="form.code !== 'offline'">
          <el-form-item label="接入网关"
            ><el-input
              v-model="form.gateway"
              placeholder="填写完整提交 URL，按原文使用"
          /></el-form-item>
          <el-form-item label="商户号"
            ><el-input v-model.trim="form.merchant" maxlength="64"
          /></el-form-item>
          <el-form-item label="渠道编码"
            ><el-input
              v-model.trim="form.bank"
              placeholder="商户中心 → 通道费率"
              maxlength="64"
          /></el-form-item>
          <el-form-item label="API Key"
            ><el-input
              v-model="form.secret"
              type="text"
              autocomplete="off"
              placeholder="填写商户 API Key"
              maxlength="512"
          /></el-form-item>
          <el-form-item label="商品名称"
            ><el-input v-model.trim="form.product" maxlength="64"
          /></el-form-item>
          <p class="tip">
            接入网关按完整 URL
            提交。所有在线通道共用「参数配置」中的支付回调域名。
          </p>
        </template>
        <el-form-item label="启用"
          ><el-switch v-model="form.enabled"
        /></el-form-item>
      </el-form>
      <template #footer
        ><el-button :disabled="busy" @click="dialog = false">取消</el-button
        ><el-button type="primary" :loading="busy" @click="save(form)"
          >保存</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>
<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
.transfer {
  justify-content: flex-start;
  align-items: center;
  margin-bottom: 16px;
}
.actions .el-button {
  margin: 0;
}
.channel-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.channel-label img {
  flex: none;
}
.tip {
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
</style>
