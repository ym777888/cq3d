/** 仅允许公开的 HTTP 或 HTTPS 查询链接。 */
export function parseDrawUrl(value) {
  const text = value?.trim() || "";
  if (!text) return null;
  const error = new Error(
    "请输入完整的 HTTP 或 HTTPS 网址，不含账号密码，最长 2048 字符",
  );
  if (
    !/^https?:\/\/[^/\\\s]/i.test(text) ||
    /[\s\\]/.test(text) ||
    text.length > 2048
  )
    throw error;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw error;
  }
  if (
    url.hostname === "api.byw.bet" ||
    [...url.searchParams.keys()].some((k) => k.toLowerCase() === "token")
  )
    throw new Error("请将开奖接口填入专用的 JSON 查询字段");
  if (url.username || url.password) throw error;
  return text;
}
/** 统一以本地日历日分组，避免 UTC 跨日。 */
export function dateOf(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export const sum = (rows, key) =>
  Math.round(rows.reduce((n, r) => n + Math.round(r[key] * 100), 0)) / 100;
/** 仅已结算订单计入会员净输赢，撤销不记入有效金额。 */
export function stats(rows) {
  const valid = rows.filter((r) => r.status !== "已撤销");
  const settled = valid.filter((r) => r.status === "已结算");
  return {
    count: valid.length,
    amount: sum(valid, "amount"),
    pending: sum(
      valid.filter((r) => r.status === "未结算"),
      "amount",
    ),
    prize: sum(settled, "prize"),
    net: sum(settled, "prize") - sum(settled, "amount"),
  };
}
