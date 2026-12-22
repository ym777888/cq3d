import { openApi, endpoint } from "./draw-api.js";
import { ids } from "./byw.js";
import { rows } from "./core.js";

/** 仅用于开奖读取。订单、房间、赔率与结算必须使用原彩种编码。 */
export function drawGame(code) {
  return code === "ca3d" ? "pc28" : code;
}

/** 关联 games g 的开奖查询统一映射到唯一数据源。 */
export const drawGameSql = "IF(g.game='ca3d','pc28',g.game)";

/** 自动发布核对彩种对应的正式 JSON 协议和类型。手动预览仍支持其他任意地址。 */
export function pcSource(value, mode = "latest", date, game = "pc28") {
  if (!value) return null;
  const raw = openApi(game, mode, value);
  if (!/^https?:\/\/api1\.byw\.bet\/api\?/i.test(raw)) return null;
  const url = endpoint(raw, date);
  const q = url.searchParams;
  if (
    url.host !== "api1.byw.bet" ||
    url.pathname !== "/api" ||
    q.get("t") !== ids[game] ||
    q.get("p") !== "json" ||
    !q.get("token") ||
    q.get("token") === "{token}" ||
    q.getAll("t").length !== 1 ||
    q.getAll("token").length !== 1 ||
    q.getAll("p").length !== 1
  )
    return null;
  url.protocol = "https:";
  if (mode === "latest") {
    if (q.has("date")) return null;
    q.set("nexttime", "1");
    q.set("limit", "5");
  } else {
    // 兼容管理员粘贴带固定日期的正式地址，仅重写本次请求，保留后台原配置。
    if (
      !/^\d{8}$/.test(date) ||
      q.getAll("date").length !== 1 ||
      !/^\d{8}$/.test(q.get("date"))
    )
      return null;
    q.set("date", date);
  }
  return url;
}

/** 单个配置无效不阻断其他彩种，试用模板不参与正式调度。 */
export function sourceUrl(g, mode, date) {
  try {
    return pcSource(
      mode === "date" ? g.dated_draw_api : g.latest_draw_api,
      mode,
      date,
      g.game,
    );
  } catch {
    return null;
  }
}

/** 只在内存中比较实际请求。密文有随机 IV，不能拿密文判断接口是否相同。 */
export async function activeSources(pool, mode, date) {
  const games = await rows(
    pool,
    `SELECT game,official_draw_url,latest_draw_api,dated_draw_api,close_seconds
    FROM games WHERE enabled=1 ORDER BY game='pc28' DESC,game`,
  );
  const unique = new Map();
  for (const g of games) {
    const url = sourceUrl(g, mode, date);
    if (!url) continue;
    url.searchParams.sort();
    if (!unique.has(url.href)) unique.set(url.href, g);
  }
  return [...unique.values()];
}

/** 不同开奖源的标准周期与开奖后首次查询延迟，单位为毫秒。 */
export function timing(game) {
  if (game === "bingo") return { step: 300000, daily: false, delay: 15000 };
  if (game === "fc3d" || game === "pl3")
    return { step: 86400000, daily: true, delay: 60000 };
  return { step: 210000, daily: false, delay: 5000 };
}
