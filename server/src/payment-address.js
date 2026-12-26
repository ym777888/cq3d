import { check } from "./core.js";

/** 统一校验支付地址，保留原始网关字符串用于表单提交。 */
export function parsePaymentAddress(input, label) {
  const raw = typeof input === "string" ? input : "";
  check(
    raw.length <= 2048 &&
      /^https?:\/\/[^/\s\\]/i.test(raw) &&
      !/[\s\\]/.test(raw) &&
      URL.canParse(raw),
    label + "请填写完整的 HTTP 或 HTTPS 地址",
  );
  const url = new URL(raw);
  check(!url.username && !url.password, label + "不能包含账号或密码");
  check(
    process.env.NODE_ENV !== "production" || url.protocol === "https:",
    label + "在生产环境须使用 HTTPS",
  );
  return url;
}
