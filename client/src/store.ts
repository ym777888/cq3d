import { computed, reactive } from "vue";
/** 会员端共享的订单；每条记录代表一条独立明细。 */
export interface Task {
  id: string;
  game: string;
  periods: number;
  multiple: number;
  tag: string;
  status: string;
  items: { content: string; amount: number }[];
}
export interface Order {
  batch?: string;
  finished?: string;
  id: string;
  game: string;
  period: string;
  content: string;
  amount: number;
  /** 下单时锁定的赔率。旧版接口可能未返回，不能以当前报价替代。 */
  odds?: string;
  time: string;
  status: "未结算" | "已中奖" | "未中奖" | "已撤销";
  prize: number;
  rebate?: number;
  tag: string;
  /** 快译与选号来源独立于用户标签，避免修改标签导致记录消失。 */
  source?: "selection" | "quick";
}
/** 额度流水，用于账变页面与余额核对。 */
export interface Ledger {
  time: string;
  type: string;
  change: number;
  frozenChange: number;
  fundId: string;
  balance: number;
  note: string;
}
/** 只缓存公开平台名，接口短暂不可用时沿用本域上次确认的名称。 */
export function cachedPlatformName() {
  try {
    return localStorage.getItem("cq3d-platform-name")?.trim() || "";
  } catch {
    return "";
  }
}

/** 页面标题和登录标识共用服务端名称，未取得名称时不写入临时文案。 */
export function updatePlatformTitle(name: string) {
  if (!name.trim()) return;
  document.title = name;
  try {
    localStorage.setItem("cq3d-platform-name", name);
  } catch {
    // 隐私模式禁止写入时，保留当前页面标题。
  }
}

/** 初始页面没有余额和流水，等待账号快照。 */
function restore() {
  return {
    branding: { name: cachedPlatformName(), line: "主线路", serviceUrl: "" },
    tasks: [] as Task[],
    notices: [] as {
      id: string;
      title: string;
      body: string;
      published: string;
    }[],
    games: [] as {
      id?: string;
      mode?: string;
      enabled: number;
      title: string;
      url: string | null;
      calculationRules: string;
      bettingRules: string;
      zone: string | null;
      opens: string | null;
      closes: string | null;
    }[],
    joined: "",
    rebates: {} as Record<string, number>,
    version: 2,
    balance: 0,
    frozen: 0,
    orders: [] as Order[],
    ledger: [] as Ledger[],
    rules: [] as { game: string; play: string; choice: string; odds: string }[],
    draws: [] as {
      game: string;
      period: string;
      digits: string;
      time: string;
    }[],
    rebate: 0,
    presets: [10, 20, 50, 100, 500, 1000],
    gameOrder: [
      "加拿大PC28",
      "加拿大28(3D)",
      "宾果28(3D)",
      "福彩3D",
      "体彩排列3",
      "重庆时时彩",
    ],
  };
}
export const store = reactive(restore());
/** 只过滤可进入的游戏，不删除会员排序及历史查询所需的停用彩种。 */
export const availableGames = computed(() => {
  const enabled = new Set(
    store.games.filter((g) => g.enabled === 1).map((g) => g.title),
  );
  return store.gameOrder.filter((name) => enabled.has(name));
});
/** 排序只交换展示中的条目，未上架彩种保留原位置。 */
export function mergeGameOrder(full: string[], visible: string[]) {
  const selected = new Set(visible);
  let index = 0;
  return full.map((name) => (selected.has(name) ? visible[index++] : name));
}
export function businessDate(now = Date.now()) {
  return new Date(now + 28800000).toISOString().slice(0, 10);
}
/** 今日输赢按结算日归属，排除撤单及未结。 */
export function todayProfit(orders: Order[], day: string) {
  return (
    orders.reduce(
      (total, o) =>
        total +
        ((o.status === "已中奖" || o.status === "未中奖") &&
        (o.finished || o.time).startsWith(day.replaceAll("-", "/"))
          ? Math.round(o.prize * 100) - Math.round(o.amount * 100)
          : 0),
      0,
    ) / 100
  );
}
/** 时钟仅用于北京时间的报表日期，不生成期号。 */
export const clock = reactive({ day: businessDate(), offset: 0 });
export function tick() {
  clock.day = businessDate(Date.now() + clock.offset);
}
/** 保留正式期号和前导零，缺少已发布结果时返回空集合。 */
export function results(game: string, date = "", draws = store.draws) {
  return draws
    .filter(
      (r) =>
        r.game === game &&
        (!date || r.time.startsWith(date.replaceAll("-", "/"))),
    )
    .map((r) => {
      const nums = [...r.digits].map(Number);
      return {
        ...r,
        nums,
        sum: nums.reduce((a, b) => a + b, 0),
        span: Math.max(...nums) - Math.min(...nums),
      };
    });
}

/** 订单列表和小票只展示成交赔率，去掉小数末尾多余的零。 */
export function orderOdds(order: Order) {
  const odds = Number(order.odds);
  return Number.isFinite(odds) && odds > 0 ? String(odds) : "—";
}

/** 在当前筛选范围内按提交批次归并，部分撤单时净额只统计有效明细。 */
export function orderGroups(rows: Order[], detail: boolean) {
  const groups = new Map<string, Order[]>();
  for (const o of rows) {
    const key = detail ? o.id : o.batch || o.id;
    const list = groups.get(key) || [];
    list.push(o);
    groups.set(key, list);
  }
  return Array.from(groups.values(), (list) => {
    const first = list[0];
    const amount = list.reduce((a, o) => a + o.amount, 0);
    const valid = list.reduce(
      (a, o) => a + (o.status === "已撤销" ? 0 : o.amount),
      0,
    );
    const prize = list.reduce((a, o) => a + o.prize, 0);
    return {
      ...first,
      // 一个批次可以含多种赔率，汇总行不能继承第一笔的赔率。
      odds: list.length === 1 ? first.odds : undefined,
      amount,
      prize,
      valid,
      estimate: list.reduce((a, o) => a + creditedRebate(o), 0),
      count: list.length,
      wins: list.filter((o) => o.prize > 0).length,
      label: list.every((o) => o.status === first.status)
        ? first.status
        : "混合状态",
      content:
        list.length === 1
          ? first.content
          : first.content + " 等 " + list.length + " 笔",
    };
  });
}

/** 报表使用已入账的退水。 */
export function creditedRebate(o: Order) {
  return o.rebate ?? 0;
}

export interface DrawTime {
  title: string;
  draw: number | null;
  phase: string;
}
/** 大厅按开奖时刻而非封盘时刻倒数，过期后只等待服务端切换期次。 */
export function homeDrawLabel(game: DrawTime | undefined, now: number) {
  if (!game) return "—";
  if (!game.draw)
    return game.phase === "等待接口开奖" ? "等待开奖" : game.phase;
  const left = Math.ceil((game.draw - now) / 1000);
  if (left <= 0) return "等待开奖";
  const parts = [Math.floor(left / 60) % 60, left % 60];
  if (left >= 3600) parts.unshift(Math.floor(left / 3600));
  return "开奖 " + parts.map((n) => String(n).padStart(2, "0")).join(":");
}
