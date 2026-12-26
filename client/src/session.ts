import { games } from "./catalog";
import { ref } from "vue";
import {
  store,
  clock,
  tick,
  type DrawTime,
  type Order,
  type Ledger,
} from "./store";
export const member = ref("");
export const avatar = ref(0);
export type Role = "member" | "agent";
/** 浏览器仅持有不可读会话 Cookie，账号名称只用于显示与防止跨标签错单。 */
export async function api<T>(
  op: string,
  role: Role,
  body: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/" + op, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "X-CQ3D": "1" },
    body: JSON.stringify({ ...body, role }),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 401) {
    location.replace(role === "agent" ? "#/agent/login" : "#/login");
  }
  if (!response.ok || !result)
    throw Object.assign(Error(result?.error || "服务暂不可用，请稍后重试"), {
      status: response.status,
    });
  return result;
}
let platformRequest = 0;
/** 公开页面不依赖会员快照，切换角色时只接受最后一次查询返回的名称。 */
export async function platformSession(role: Role) {
  const seq = ++platformRequest;
  const data = await api<{ login: string; platformName?: string }>(
    "session",
    role,
  );
  if (seq === platformRequest && data.platformName?.trim())
    store.branding.name = data.platformName.trim();
  return data.login;
}

let statusRequest = 0,
  accountRequest = 0;
/** 复用会员会话检查，较早返回的旧状态不能覆盖刷新后的名单。 */
export async function syncGameAccess(
  onTimes?: (times: DrawTime[], now: number) => void,
) {
  const seq = ++statusRequest;
  const data = await api<{
    login: string;
    enabledGames?: string[];
    drawTimes?: DrawTime[];
    now?: number;
  }>("session", "member");
  if (
    seq === statusRequest &&
    data.login &&
    data.login === member.value &&
    data.enabledGames
  ) {
    if (data.drawTimes && data.now) onTimes?.(data.drawTimes, data.now);
    const enabled = new Set(data.enabledGames);
    for (const g of store.games) g.enabled = enabled.has(g.title) ? 1 : 0;
  }
  return data.login;
}
/** 用当前会员的服务端快照整体替换订单及余额，不接受本地历史种子。 */
export async function syncMember() {
  const request = ++accountRequest;
  const result = await api<{
    login?: string;
    avatar?: number;
    preferences?: Preferences;
    joined: string;
    games: typeof store.games;
    branding?: typeof store.branding;
    draws: typeof store.draws;
    rules: typeof store.rules;
    notices: typeof store.notices;
    tasks: typeof store.tasks;
    now: number;
    orders: Order[];
    ledger: Ledger[];
    balance: number;
    frozen: number;
  }>("account", "member");
  // 结算通知可能与下单后的刷新交叠，较早请求不能覆盖较新的余额。
  if (request !== accountRequest) return;
  if (result.now) {
    clock.offset = result.now - Date.now();
    tick();
  }
  if (result.login) {
    avatar.value = result.avatar ?? 0;
    ++statusRequest;
    store.games = result.games;
    if (result.branding) store.branding = result.branding;
    store.draws = result.draws;
    store.rules = result.rules;
    store.joined = result.joined;
    store.notices = result.notices;
  }
  if (result.login && result.login !== member.value) {
    store.rebates = {};
    member.value = result.login;
    // 切换账号时清空上个账号的退水和界面偏好，不复用其报表比例。
    store.rebate = 0;
    store.presets = [10, 20, 50, 100, 500, 1000];
    store.gameOrder = [
      "加拿大PC28",
      "加拿大28(3D)",
      "宾果28(3D)",
      "福彩3D",
      "体彩排列3",
    ];
  }
  if (result.preferences) Object.assign(store, result.preferences);
  // 旧会员仅保存了原有彩种，按目录追加新房间，未接入的彩种不参与偏好提交。
  if (result.login) {
    const names = games
      .map((g) => g.name)
      .filter((name) => store.games.some((g) => g.title === name));
    store.gameOrder = [
      ...new Set([
        ...store.gameOrder.filter((n) => names.includes(n)),
        ...names,
      ]),
    ];
  }
  Object.assign(store, {
    tasks: result.tasks,
    orders: result.orders,
    ledger: result.ledger,
    balance: result.balance,
    frozen: result.frozen,
  });
}
type Preferences = Pick<
  typeof store,
  "rebate" | "rebates" | "gameOrder" | "presets"
>;
/** 仅在服务端保存成功后更新共享设置，避免失败时误报。 */
export async function savePrefs(changes: Partial<Preferences>) {
  const { gameOrder, presets, rebates, rebate } = store;
  const next = { gameOrder, presets, rebates, rebate, ...changes };
  await api("preferences", "member", { account: member.value, ...next });
  Object.assign(store, next);
}
