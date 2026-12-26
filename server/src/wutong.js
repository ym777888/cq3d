import { paymentEvent, paymentError } from "./payment-log.js";
import { isIP } from "node:net";
import { publicAddress } from "./public-address.js";
import { postPayment } from "./payment-gateway.js";
import { parsePaymentAddress } from "./payment-address.js";
import { createHash, timingSafeEqual } from "node:crypto";
import { check } from "./core.js";

/** 梧桐协议按 ASCII 字段名排序并拼接原值，表单转义发生在签名之后。 */
function sign(fields, key) {
  const raw = Object.keys(fields)
    .sort()
    .filter((k) => fields[k])
    .map((k) => k + "=" + fields[k])
    .join("&");
  return createHash("md5")
    .update(raw + "&key=" + key)
    .digest("hex")
    .toUpperCase();
}

/** 网关是完整提交 URL。仅解析校验，不能重建 URL 或改写路径、查询参数和编码。 */
export function validateSettings({ gateway, merchant, bank, product }) {
  parsePaymentAddress(gateway, "接入网关");
  for (const code of [merchant, bank])
    check(
      typeof code === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(code),
      "商户号或渠道编码无效",
    );
  check(
    typeof product === "string" && product.trim() && product.length <= 64,
    "请填写商品名称，最多 64 字",
  );
}

/** 商品名按协议不参与签名，会员备注不发送给支付平台。 */
function checkout(order, amount, settings, key) {
  const { gateway, site, merchant, bank, product, date } = settings;
  const fields = {
    pay_memberid: merchant,
    pay_orderid: order,
    pay_applydate: date,
    pay_bankcode: bank,
    pay_amount: amount,
    pay_notifyurl: site + "/api/pay/wutong/notify",
    pay_callbackurl: site + "/api/pay/wutong/return",
  };
  return {
    action: gateway,
    fields: {
      ...fields,
      pay_md5sign: sign(fields, key),
      pay_productname: product,
    },
  };
}

/** 兼容 JSON 顶层或 data/result 中的常用链接字段，绝不执行返回的 HTML。 */
function jsonLink(value) {
  if (typeof value === "string")
    return /^https?:\/\//i.test(value) ? value : undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  for (const name of [
    "payurl",
    "paymenturl",
    "redirecturl",
    "cashierurl",
    "paylink",
    "url",
  ]) {
    const key = Object.keys(value).find(
      (k) => k.replaceAll("_", "").toLowerCase() === name,
    );
    if (key && typeof value[key] === "string" && value[key]) return value[key];
  }
}

/** 只提取跳转目标。HTTP 跳转允许相对路径，纯文本和 JSON 链接必须是完整网址。 */
export function paymentLink(gateway, { status, location, body }) {
  let link;
  const error = "支付通道未返回有效的支付页面地址，请联系管理员";
  if ([301, 302, 303, 307, 308].includes(status)) {
    check(
      typeof location === "string" &&
        location.trim() &&
        URL.canParse(location, gateway),
      error,
      502,
    );
    link = new URL(location, gateway).href;
  } else {
    check(status >= 200 && status < 300, "支付通道下单失败，请联系管理员", 502);
    let data;
    try {
      // 通道可能直接返回支付网址。只去掉首尾空白，保留原始路径和查询编码。
      const text = body.trim();
      data = /^https?:\/\//i.test(text) ? text : JSON.parse(text);
    } catch {
      check(false, error, 502);
    }
    check(
      data &&
        ![false, 0, "false", "0"].includes(data.success) &&
        !/^(fail(ed)?|error|false)$/i.test(data.status) &&
        (data.code == null || /^(0+|1|200|success|ok)$/i.test(data.code)) &&
        (data.returncode == null || data.returncode === "00"),
      "支付通道拒绝下单，请核对充值信息",
      502,
    );
    link = jsonLink(data.data) ?? jsonLink(data.result) ?? jsonLink(data);
  }
  check(
    typeof link === "string" &&
      link.length <= 8192 &&
      /^https?:\/\//i.test(link) &&
      !/[\s\\]/.test(link) &&
      URL.canParse(link),
    error,
    502,
  );
  const url = new URL(link);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  check(
    !url.username &&
      !url.password &&
      !/^localhost\.?$/i.test(host) &&
      (!isIP(host) || publicAddress(host)) &&
      (process.env.NODE_ENV !== "production" || url.protocol === "https:"),
    error,
    502,
  );
  return link;
}

/** 在业务服务签名并提交，会员只接收收银台网址。 */
export async function createCheckout(order, amount, settings, key) {
  const { action, fields } = checkout(order, amount, settings, key);
  // 明文密钥仅用于服务端下单日志，保持与网关表单分离。
  paymentEvent(
    "通道下单请求",
    {
      method: "POST",
      gateway: action,
      apiKey: key,
      fields,
    },
    fields.pay_orderid,
  );
  const response = await postPayment(action, fields);
  try {
    const link = paymentLink(action, response);
    paymentEvent("支付链接解析成功", { paymentUrl: link });
    return link;
  } catch (error) {
    paymentError("支付链接解析失败", error);
    throw error;
  }
}

/** 只接受签名覆盖的成功交易，返回商户范围内唯一的流水标识。 */
export function verifyNotification(body, request, key) {
  const {
    memberid,
    orderid,
    amount,
    transaction_id,
    datetime,
    returncode,
    attach = "",
    sign: signature,
  } = body;
  const fields = {
    memberid,
    orderid,
    amount,
    transaction_id,
    datetime,
    returncode,
    attach,
  };
  check(
    Object.values(fields).every(
      (v) => typeof v === "string" && !v.includes("&"),
    ) &&
      memberid === request.payment_snapshot.merchant &&
      orderid === request.payment_order &&
      /^[\x21-\x7e]{1,128}$/.test(transaction_id) &&
      datetime &&
      returncode === "00" &&
      /^(0|[1-9]\d{0,12})(\.\d{1,2})?$/.test(amount) &&
      typeof signature === "string" &&
      /^[A-F0-9]{32}$/.test(signature) &&
      timingSafeEqual(Buffer.from(signature), Buffer.from(sign(fields, key))),
    "支付通知无效",
  );
  const [whole, cents = ""] = amount.split(".");
  check(whole + "." + cents.padEnd(2, "0") === request.amount, "支付金额不符");
  return memberid + ":" + transaction_id;
}
