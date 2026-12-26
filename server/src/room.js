import { drawGame } from "./draw-source.js";
import { historyStart } from "./draw-history.js";
import { cycleMessages } from "./game-cycle.js";
import { check, rows, token, digest } from "./core.js";

/** 未选头像时保持旧版按会员编号分配的顺序。 */
export function avatarIndex(id, value) {
  return Number.isInteger(value) && value >= 0 && value < 48
    ? value
    : Number(BigInt(id) % 24n);
}
const salt = token();
/** 仅校验本人的房间订阅标识，不向其他会员传递账号资料。 */
export function roomKey(game, id) {
  return digest(salt + ":" + game + ":" + id)
    .toString("hex")
    .slice(0, 24);
}

/** 在查询前获取游标，订阅时补发查询期间已提交的变化。 */
export async function room(pool, user, b, currentTime, live) {
  check(
    typeof b.game === "string" && b.text === undefined,
    "仅支持查看彩种房间",
  );
  const [g] = await rows(pool, "SELECT game,title FROM games WHERE title=?", [
    b.game,
  ]);
  check(g && g.title === b.game, "彩种不存在");

  const cursor = live.cursor(g.title, g.game);
  const now = currentTime();
  // 保留服务端入房关系，不查询名单，也不广播入房事件。
  await rows(
    pool,
    "INSERT IGNORE INTO game_room_members(game,member_id) VALUES(?,?)",
    [g.game, user.id],
  );
  const data = await roomHistory(pool, g.game, live.cycles.get(g.game), now);
  return { ...cursor, self: roomKey(g.title, user.id), now, ...data };
}

/** 仅投影本站正式注单的玩法、金额及匿名身份。撤单和原始输入均不公开。 */
async function roomBets(pool, code, periods) {
  if (!periods.length) return [];
  const bets = await rows(
    pool,
    `SELECT o.id,b.period,b.member_id,m.login,g.title,
 JSON_EXTRACT(m.preferences,'$.avatar') avatar,b.created_at at_ms,
 o.play,o.option_key,o.amount FROM order_batches b JOIN orders o ON o.batch_id=b.id AND o.game=b.game
 JOIN members m ON b.member_id=m.id JOIN games g ON g.game=b.game
 JOIN periods p ON p.game=b.game AND p.period=b.period
 WHERE b.game=? AND b.period IN (${periods.map(() => "?").join(",")}) AND o.state<>'cancelled'
 AND b.created_at>=p.opens_at AND b.created_at<p.closes_at
 ORDER BY b.created_at DESC,o.id DESC LIMIT 100`,
    [code, ...periods],
  );
  return bets.reverse().map((b) => ({
    id: "order" + b.id,
    period: b.period,
    type: "bet",
    at: Number(b.at_ms),
    name: "***" + b.login.slice(Math.max(1, b.login.length - 3)),
    key: roomKey(b.title, b.member_id),
    avatar: avatarIndex(b.member_id, b.avatar),
    label:
      b.play === "主势盘"
        ? b.option_key
        : b.play === "定位"
          ? b.option_key.replace(
              /^第([123])球 /,
              (_, n) => "百十个"[Number(n) - 1],
            )
          : b.play + (b.option_key || ""),
    cents: Math.round(Number(b.amount) * 100),
  }));
}

/** 只读取本彩种本期正式单。待结算组排在前面，防止截取前十后漏掉仍在派奖的会员。 */
export async function roomWinners(pool, code, period) {
  const result = await rows(
    pool,
    `
    SELECT m.login, MAX(o.prize) prize, MAX(o.state='pending') waiting
    FROM order_batches b JOIN orders o ON o.batch_id=b.id AND o.game=b.game
    JOIN members m ON m.id=b.member_id
    WHERE b.game=? AND b.period=? AND o.state<>'cancelled'
    GROUP BY b.member_id,m.login
    HAVING waiting=1 OR prize>0
    ORDER BY waiting DESC,prize DESC,b.member_id LIMIT 10`,
    [code, period],
  );
  // null 表示等待，空数组才代表整期无人中奖。金额保留 DECIMAL 原文。
  if (Number(result[0]?.waiting)) return null;
  return result.map(({ login, prize }) => ({
    name: "***" + login.slice(Math.max(1, login.length - 3)),
    prize: String(prize),
  }));
}

/** 快照与推送共用同一时间线，跨期保留最近三次开奖、开封盘及正式注单。 */
export async function roomHistory(pool, code, cycle, now = Date.now()) {
  // DATETIME 按连接的 UTC 约定直接读为 Date，避免 UNIX_TIMESTAMP 按 MySQL 本地时区重复换算。
  const list = await rows(
    pool,
    `SELECT r.period,r.digits,r.published_at at_ms,
 p.opens_at opened,p.closes_at stopped
 FROM draw_results r JOIN periods p ON p.game=r.game AND p.period=r.period
 WHERE r.game=? AND p.state='drawn' AND r.published_at BETWEEN ? AND ?
 ORDER BY p.draw_at DESC,p.period DESC LIMIT 3`,
    [drawGame(code), new Date(historyStart(now)), new Date(now)],
  );
  // 上期结果可能晚于下期计划开盘。按期次及阶段组装，不以供应商发布时间全局混排。
  const bets = await roomBets(
    pool,
    code,
    [...list.map((r) => r.period), cycle.period].filter(Boolean),
  );
  const periodMessages = (round) => {
    const [start, stop] = cycleMessages(round);
    if (!start || start.type === "prepare") return [];
    return [
      start,
      ...bets.filter((b) => b.period === round.period),
      ...(stop ? [stop] : []),
    ];
  };
  const latest = list[0];
  const awards = latest
    ? {
        period: latest.period,
        winners: await roomWinners(pool, code, latest.period),
      }
    : null;
  const history = list.reverse().flatMap((r) => [
    ...periodMessages({
      period: r.period,
      opens: Number(r.opened),
      closes: Number(r.stopped),
      state: "closed",
    }),
    {
      id: "draw" + r.period,
      period: r.period,
      type: "draw",
      at: Number(r.at_ms),
      label: r.period + "期开奖",
      nums: [...r.digits].map(Number),
    },
  ]);
  if (!list.some((r) => r.period === cycle.period))
    history.push(...periodMessages(cycle));
  return {
    phase: cycle.phase,
    period: cycle.period,
    deadline: cycle.deadline,
    closes: cycle.closes ?? null,
    draw: cycle.draw ?? null,
    awards,
    messages: history,
  };
}
