import { dayPlan, plannedPeriod, planWindow } from "./draw-plan.js";
import { drawGame, sourceUrl } from "./draw-source.js";

import { rows, transaction } from "./core.js";

const pacificHour = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Los_Angeles",
  hour: "2-digit",
  hourCycle: "h23",
});

/** 各彩种共用当地时间窗口，含起点、不含末期开奖时刻。支持跨日及已配置的休市日。 */
export function operatingWindow(game, at) {
  if (!game.enabled) return { phase: "已停用" };
  if (
    game.mode === "pending" ||
    !game.zone ||
    !game.start ||
    !game.end ||
    (game.start === game.end &&
      !(game.mode === "reference" && ["fc3d", "pl3"].includes(game.code)))
  )
    return { phase: "时段待配置" };
  if (game.collection?.numbering === "date3" || game.collection?.breakStart)
    return planWindow(dayPlan(game), at);
  const date = new Date(at + 28800000).toISOString().slice(0, 10);
  if (
    ["fc3d", "pl3"].includes(game.code) &&
    ((date >= "2026-02-14" && date <= "2026-02-23") ||
      (date >= "2026-10-01" && date <= "2026-10-04"))
  )
    return { phase: "休市" };
  const zone =
    game.zone === "America/Vancouver" &&
    at >= Date.parse("2026-03-08T10:00:00Z")
      ? "Etc/GMT+7"
      : game.zone;
  const time = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(at);
  const ms = (t) => {
    const [h, m, s = 0] = t.split(":").map(Number);
    return (3600 * h + 60 * m + s) * 1000;
  };
  const day = 86400000,
    elapsed = (day + ms(time) + (at % 1000) - ms(game.start)) % day;
  const length = (day + ms(game.end) - ms(game.start)) % day || day;
  // 规则采用 PDT/PST。以开盘日的偏移锚定整个周期，避免凌晨切换时区时跳期或重播。
  if (game.mode === "reference" && zone === "America/Los_Angeles") {
    const midnight = Math.floor(at / day) * day;
    const anchor = (d) => {
      // UTC 正午在太平洋时间为 04 或 05 点，已越过当日切换点。
      const localHour = Number(pacificHour.format(d + 12 * 3600000));
      return d + (12 - localHour) * 3600000 + ms(game.start);
    };
    const today = anchor(midnight);
    const start = at >= today ? today : anchor(midnight - day);
    const next = at >= today ? anchor(midnight + day) : today;
    const step = game.cycleSeconds * 1000;
    // 春季两窗口重叠时仅保留完整期次，不插入缩短的尾期。
    const end =
      start + length > next && step > 0
        ? start + Math.floor((next - start) / step) * step
        : start + length;
    return at < end ? { start, end } : { phase: "非运营时段" };
  }
  if (elapsed >= length) return { phase: "非运营时段" };
  return { start: at - elapsed, end: at - elapsed + length };
}

const idle = (phase) => ({
  phase,
  period: null,
  deadline: null,
  state: "idle",
});
/** 统一按绝对时间判定阶段。非站内已排期数据优先，站内期号以实际窗口的 UTC 起点编码。 */
export function cycleAt(game, at, external) {
  const window = operatingWindow(game, at);
  if (window.phase) return idle(window.phase);
  let period,
    opens,
    closes,
    draw,
    slot,
    site = true;
  // 正式源开奖延迟时保持等待，不在两期之间跳回 S 期或继续推算后续号码。
  if (game.feed && !external) return idle("等待接口开奖");
  if (external && (external.opens <= at || game.feed) && external.draw > at) {
    site = false;
    period = external.period;
    opens = external.opens;
    slot = game.feed ? opens - 4000 : opens;
    draw = external.draw;
    closes = Math.min(external.closes, draw - game.seconds * 1000, window.end);
  } else {
    const step = game.cycleSeconds * 1000;
    if (!(step >= 10000 && step > game.seconds * 1000 + 4000))
      return idle("周期待配置");
    slot = window.start + Math.floor((at - window.start) / step) * step;
    // 后续每期的前四秒为准备时间，末期截止于当天运营窗口。不能容纳一次完整开盘时停止排期。
    opens =
      slot + (slot === window.start && game.start !== game.end ? 0 : 4000);
    draw = Math.min(slot + step, window.end, external?.opens ?? Infinity);
    closes = draw - game.seconds * 1000;
    if (closes <= opens) return idle("等待下一期");
    if (game.collection?.numbering === "date3") {
      const n = window.first + (slot - window.start) / step;
      period = "S" + plannedPeriod(dayPlan(game), at, n).period;
    } else
      period =
        "S" + new Date(slot).toISOString().slice(0, 19).replace(/\D/g, "");
  }
  const base = { period, opens, closes, draw, slot, site };
  if (!site && ["void", "drawn"].includes(external.state))
    return idle(external.state === "void" ? "本期作废" : "已开奖");
  if (at < opens)
    return {
      ...base,
      state: "scheduled",
      phase: "新一期准备",
      deadline: opens,
    };
  if (at < closes && (site || external.state !== "closed"))
    return { ...base, state: "open", phase: "已开盘", deadline: closes };
  return { ...base, state: "closed", phase: "封盘待开奖", deadline: draw };
}

/** 只在阶段变化时写入站内期次。已开奖、已作废和外部期次不能被重新排期覆盖。 */
async function savePeriod(pool, code, cycle, at) {
  return transaction(pool, async (c) => {
    const active = cycle.site ? cycle.period : "";
    await rows(
      c,
      "UPDATE periods SET state='closed' WHERE game=? AND site_generated=1 AND state IN ('scheduled','open') AND period<>?",
      [code, active],
    );
    if (cycle.feed && code !== "ca3d") {
      await rows(
        c,
        "UPDATE periods SET state='closed' WHERE game=? AND site_generated=0 AND state IN ('scheduled','open') AND draw_at<=?",
        [code, new Date(at)],
      );
      if (cycle.period)
        await rows(
          c,
          "UPDATE periods SET state=? WHERE game=? AND period=? AND site_generated=0 AND state IN ('scheduled','open')",
          [cycle.state, code, cycle.period],
        );
    }
    if (!active) return cycle;
    const [existing] = await rows(
      c,
      "SELECT state,site_generated FROM periods WHERE game=? AND period=? FOR UPDATE",
      [code, active],
    );
    if (
      existing &&
      (!existing.site_generated || ["drawn", "void"].includes(existing.state))
    )
      return idle(existing.state === "drawn" ? "已开奖" : "等待下一期");
    const params = [
      new Date(cycle.opens),
      new Date(cycle.closes),
      new Date(cycle.draw),
      cycle.state,
      code,
      cycle.period,
    ];
    if (existing)
      await rows(
        c,
        "UPDATE periods SET opens_at=?,closes_at=?,draw_at=?,state=? WHERE game=? AND period=?",
        params,
      );
    else
      await rows(
        c,
        "INSERT INTO periods(opens_at,closes_at,draw_at,state,game,period,site_generated) VALUES(?,?,?,?,?,?,1)",
        params,
      );
    return cycle;
  });
}

/** 一次调度覆盖全部彩种，不依赖在线人数。更新串行执行，重启直接定位当前期，不回放停机时段。 */
export function createCycles(pool, now, changed) {
  const health = new Map();
  const states = new Map(),
    signatures = new Map();
  let running;
  async function refresh() {
    const at = now();
    const games = await rows(
      pool,
      `SELECT g.game code,g.title,g.enabled,g.draw_config collection,g.cycle_seconds cycleSeconds,g.close_seconds seconds,
    hours_mode mode,hours_zone zone,TIME_FORMAT(opens_local,'%H:%i:%s') AS \`start\`,TIME_FORMAT(closes_local,'%H:%i:%s') AS \`end\`,
    g.latest_draw_api drawApi,p.period,p.opens_at,p.closes_at,p.draw_at,p.state
    FROM games g LEFT JOIN periods p ON p.game=g.game AND p.period=(
      SELECT q.period FROM periods q WHERE q.game=g.game AND q.site_generated=0 AND q.draw_at>? ORDER BY q.draw_at,q.period LIMIT 1
    )`,
      [new Date(at)],
    );
    const canada = games.find((g) => g.code === "pc28");
    // 单个彩种的配置异常不能阻止其他彩种推进。
    // 同时开盘时串行提交，避免首次插入在空索引上竞争间隙锁。
    let failed;
    for (const g of games) {
      try {
        // 同一轮调度直接复用正式期次，3D 不另建站内期号，也不能改写 PC28 期次状态。
        const shared = drawGame(g.code) === "pc28";
        const source = shared ? canada : g;
        const external = source.period
          ? {
              period: source.period,
              opens: +source.opens_at,
              closes: +source.closes_at,
              draw: +source.draw_at,
              state: source.state,
            }
          : null;
        const { drawApi, ...config } = g;
        config.feed =
          !!g.enabled &&
          !!sourceUrl(
            {
              game: g.code,
              latest_draw_api: drawApi,
              collection: g.collection,
            },
            "latest",
          );
        const next = cycleAt(
          config,
          at,
          shared && !config.feed ? null : external,
        );
        if (config.feed) {
          next.feed = true;
          // 供应商通常晚几秒公布，保留刚封盘的真实期号及停止播报。
          const prior = states.get(g.code);
          if (
            next.phase === "等待接口开奖" &&
            prior?.feed &&
            prior.period &&
            at >= prior.draw &&
            at - prior.draw < g.cycleSeconds * 1000
          ) {
            Object.assign(next, prior, {
              state: "closed",
              phase: "等待接口开奖",
              deadline: null,
            });
          }
        }
        const signature = JSON.stringify(next);
        // 相邻轮次阶段不变也要记录成功心跳，避免把长周期误判为停机。
        if (signatures.get(g.code) === signature) {
          health.set(g.code, { last: at, failed: false });
          continue;
        }
        const current = await savePeriod(pool, g.code, next, at);
        signatures.set(g.code, signature);
        states.set(g.code, current);
        changed(config, current);
        health.set(g.code, { last: at, failed: false });
      } catch (error) {
        health.set(g.code, { ...health.get(g.code), failed: true });
        failed ??= error;
      }
    }
    if (failed) throw failed;
  }
  function tick() {
    if (!running)
      running = refresh().finally(() => {
        running = null;
      });
    return running;
  }
  /** 保存配置后等待旧轮次结束，保证读取到已提交的新配置。 */
  async function reload() {
    if (running) await running;
    return tick();
  }
  const get = (code) => states.get(code) || idle("等待期次");
  return {
    tick,
    reload,
    get,
    health: () => Object.fromEntries(health),
    list: () => Object.fromEntries(states),
  };
}

/** 机器人播报由阶段时间生成，稳定编号确保重连和切换订阅不会重复追加。 */
export function cycleMessages(cycle) {
  if (!cycle.period) return [];
  const { period, slot, opens, closes, state } = cycle;
  const event = (type, at, text) => ({
    id: type + period,
    period,
    type,
    at,
    label: period + "期" + text,
  });
  if (state === "scheduled") return [event("prepare", slot, "准备")];
  const result = [event("start", opens, "开始")];
  if (state === "closed") result.push(event("stop", closes, "停止"));
  return result;
}
