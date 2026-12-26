/** 新彩种先以停用、时段待确认状态保存，避免套用其他彩种的运营时段或接口。 */
export function newGameDraft() {
  return {
    game: "",
    status: "停用",
    cycleSeconds: 180,
    collection: {
      digits: 3,
      delay: 5,
      numbering: "serial",
      breakStart: "",
      breakEnd: "",
    },
    seconds: 30,
    schedule: { mode: "pending", zone: "Asia/Shanghai", start: "", end: "" },
    officialDrawUrl: "",
    latestDrawApi: "",
    datedDrawApi: "",
  };
}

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

/** 全部正式注单先按会员分组，列表筛选和分页不影响累计输赢。 */
export function memberRows({ members, orders, tasks }, today = dateOf()) {
  const byMember = new Map(),
    paused = new Map();
  for (const order of orders) {
    if (!byMember.has(order.member)) byMember.set(order.member, []);
    byMember.get(order.member).push(order);
  }
  for (const task of tasks) {
    if (task.status === "已停押")
      paused.set(task.member, (paused.get(task.member) || 0) + 1);
  }
  return members.map((m) => {
    const history = byMember.get(m.member) || [];
    const { pending, net } = stats(history);
    return {
      ...m,
      agentLogin: m.agentLogin === null ? "未绑定" : m.agentLogin,
      pending,
      paused: paused.get(m.member) || 0,
      today: stats(
        history.filter(
          (o) => o.finished?.slice(0, 10).replaceAll("/", "-") === today,
        ),
      ).net,
      totalNet: net,
    };
  });
}
