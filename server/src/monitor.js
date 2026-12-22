import { drawGameSql } from "./draw-source.js";
import { rows } from "./core.js";

/** 只把需要干预的情况列为告警。站内期次按设计不会自动产生结果。 */
export function gameAlerts(cycle, health, previous, now) {
  const warnings = [];
  if (health.failed) warnings.push("调度执行失败");
  else if (health.last == null) warnings.push("尚未收到调度心跳");
  else if (now - health.last > 5000) warnings.push("调度心跳超时");
  if (["时段待配置", "周期待配置"].includes(cycle.phase))
    warnings.push(cycle.phase);
  if (cycle.deadline != null && now - cycle.deadline > 5000)
    warnings.push("阶段切换超时");
  if (
    previous &&
    !previous.site &&
    !previous.digits &&
    now - previous.draw > 60000
  )
    warnings.push("上期结果逾期未发布");
  return warnings;
}

/** 仅面向管理员。按同一次状态机快照查询本期有效订单和上期结果，不向监控端返回会员标识。 */
export async function gameMonitor(pool, live, now) {
  const at = now();
  const cycles = live.cycles.list(),
    health = live.cycles.health(),
    online = live.online();
  const current = Object.entries(cycles).filter(([, c]) => c.period != null);
  // 以彩种和期号联合过滤，避免同一期号的两款加拿大彩种相互串账。
  const totals = current.length
    ? await rows(
        pool,
        `SELECT b.game,COUNT(DISTINCT b.member_id) players,SUM(o.amount) amount
 FROM order_batches b JOIN orders o ON o.batch_id=b.id AND o.game=b.game
 WHERE o.state<>'cancelled' AND (b.game,b.period) IN (${current.map(() => "(?,?)").join(",")})
 GROUP BY b.game`,
        current.flatMap(([game, c]) => [game, c.period]),
      )
    : [];
  // 以最近到期的一期为准，不能在上期缺号时拿更早的号码顶替。
  const formal = [
    "ca3d",
    ...Object.keys(cycles).filter((code) => cycles[code].feed),
  ];
  const games = await rows(
    pool,
    `SELECT g.game,g.title,p.period,p.site_generated,p.draw_at,
 IF(p.state='drawn' AND r.published_at<=?,r.digits,NULL) digits
 FROM games g LEFT JOIN periods p ON p.game=${drawGameSql} AND p.period=(
 SELECT q.period FROM periods q WHERE q.game=${drawGameSql} AND (g.game NOT IN (${formal.map(() => "?").join(",")}) OR q.site_generated=0) AND q.draw_at<=? AND q.state<>'void'
 ORDER BY q.draw_at DESC,q.period DESC LIMIT 1)
 LEFT JOIN draw_results r ON r.game=p.game AND r.period=p.period ORDER BY g.game`,
    [new Date(at), ...formal, new Date(at)],
  );
  const [waiting] = await rows(
    pool,
    "SELECT COUNT(*) pending FROM orders WHERE state='pending'",
  );
  return {
    lottery: { ...live.cycles.stats(), pending: Number(waiting.pending) },
    now: at,
    uptime: Math.floor(process.uptime()),
    online: online.total,
    games: games.map((g) => {
      const cycle = cycles[g.game] ?? {
        state: "idle",
        phase: "等待期次",
        period: null,
      };
      const record = health[g.game] ?? {};
      const stats = totals.find((t) => t.game === g.game);
      const previous = g.period
        ? {
            period: g.period,
            site: !!g.site_generated,
            draw: +g.draw_at,
            digits: g.digits,
          }
        : null;
      return {
        game: g.game,
        title: g.title,
        ...cycle,
        heartbeat: record.last ?? null,
        online: online.byGame[g.game] ?? 0,
        players: Number(stats?.players ?? 0),
        amount: Number(stats?.amount ?? 0),
        previous,
        alerts: gameAlerts(cycle, record, previous, at),
      };
    }),
  };
}
