import { activeSources, drawGame, sourceUrl, timing } from "./draw-source.js";
import { ids } from "./byw.js";
export { pcSource } from "./draw-source.js";
import { fetchLog } from "./lottery-admin.js";
import { check, rows, transaction } from "./core.js";
import { readApi } from "./draw-api.js";

const bjDay = (t) =>
  new Date(t + 28800000).toISOString().slice(0, 10).replaceAll("-", "");

/** 供应商时刻为北京时间，拒绝不存在的日期和隐式时区转换。 */
function stamp(value) {
  check(
    typeof value === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value),
    "时间格式无效",
  );
  const t = Date.parse(value.replace(" ", "T") + "+08:00");
  check(
    Number.isFinite(t) &&
      new Date(t + 28800000).toISOString().slice(0, 19).replace("T", " ") ===
        value,
    "时间无效",
  );
  return t;
}

/**
 * 宾果整日按 07:05 至 23:55 每五分钟一期核对。只识别完整连续的 203 期中
 * 单独迟发的一期，两侧均须正常。仅标记计划时刻，原始发布时间仍随号码保存。
 */
function delayedBingo(list) {
  if (list.length !== 203) return;
  const midnight =
    Math.floor((list[0].at + 28800000) / 86400000) * 86400000 - 28800000;
  let delayed;
  for (const [i, r] of list.entries()) {
    if (Number(r.period) !== Number(list[0].period) - i) return;
    const planned = midnight + (23 * 60 + 55 - 5 * i) * 60000;
    const delay = r.at - planned;
    if (delay >= 0 && delay < 300000) continue;
    if (
      delayed ||
      !i ||
      i === list.length - 1 ||
      delay < 300000 ||
      delay > 3600000
    )
      return;
    delayed = { record: r, planned };
  }
  if (delayed) delayed.record.planned = delayed.planned;
}

/** 逐期验证结果。只有相邻期号和下一时刻相符时才预排下一期，不推算号码。 */
export function parsePcFeed(data, now, date, game = "pc28") {
  const { step, daily } = timing(game);
  check(
    !!ids[game] &&
      String(data?.type) === ids[game] &&
      Array.isArray(data.data) &&
      data.data.length > 0 &&
      data.data.length <= 500 &&
      Number(data.rows) === data.data.length &&
      !/试用|随机|测试|trial/i.test(String(data.message || "")),
    "开奖来源或彩种不符",
  );
  const list = data.data
    .map((r) => {
      const period = String(r.expect),
        at = stamp(r.opentime);
      check(
        /^\d{6,12}$/.test(period) &&
          typeof r.opencode === "string" &&
          /^\d,\d,\d$/.test(r.opencode) &&
          at <= now &&
          (!date || bjDay(at) === date),
        "期次或号码无效",
      );
      return { period, at, digits: r.opencode.replaceAll(",", "") };
    })
    .sort((a, b) => Number(b.period) - Number(a.period));
  if (date && game === "bingo") delayedBingo(list);
  for (let i = 1; i < list.length; i++) {
    const newer = list[i - 1],
      older = list[i];
    const distance = Number(newer.period) - Number(older.period);
    check(distance > 0, "重复期次");
    // 日期源可能批量补发相邻期，发布时间短暂倒置。保留每期原始时间和号码，
    // 仅容许孤立的相邻期在 30 秒内倒置，实时源仍须严格递增才能排下一期。
    if ((newer.planned ?? newer.at) <= (older.planned ?? older.at)) {
      check(
        date &&
          distance === 1 &&
          older.at - newer.at <= 30000 &&
          (i < 2 || list[i - 2].at > older.at) &&
          (i + 1 === list.length || list[i + 1].at < newer.at),
        "乱序期次",
      );
    }
  }
  if (date) return { list };
  const newest = list[0];
  const draw = stamp(data.nexttime);
  const canada = drawGame(game) === "pc28";
  // 宾果隔夜重开，日彩可能休市。只认可接口给出的时间，跨年可能重编期号，禁止直接加一。
  const gap = draw - newest.at;
  const intervalOk = canada
    ? Math.abs(gap - step) <= 30000
    : daily
      ? gap >= 20 * 3600000 && gap <= 2 * step
      : Math.abs(gap - step) <= 120000 ||
        (gap > step && gap <= 8 * 3600000 && bjDay(draw) !== bjDay(newest.at));
  check(
    now - newest.at < (canada ? 3600000 : daily ? 3 * step : 9 * 3600000),
    "最新开奖已过期",
  );
  const next =
    draw > now &&
    intervalOk &&
    list.length >= 2 &&
    +newest.period === +list[1].period + 1 &&
    (canada || bjDay(newest.at).slice(0, 4) === bjDay(draw).slice(0, 4))
      ? {
          draw,
          period: String(+newest.period + 1).padStart(
            newest.period.length,
            "0",
          ),
        }
      : null;
  return { list, next };
}

/** 正式期号独立于历史 S 期。落库前重新检查启停及源配置，重复结果幂等，冲突整批回滚。 */
export async function savePcFeed(pool, source, { list, next }, now) {
  return transaction(pool, async (c) => {
    const game = source.game ?? "pc28",
      code = drawGame(game);
    const [g] = await rows(
      c,
      "SELECT enabled,latest_draw_api,dated_draw_api,close_seconds FROM games WHERE game=? FOR UPDATE",
      [game],
    );
    if (
      !g?.enabled ||
      g.latest_draw_api !== source.latest_draw_api ||
      g.dated_draw_api !== source.dated_draw_api
    )
      return false;
    const { step } = timing(game),
      lead = g.close_seconds * 1000;
    check(lead + 4000 < step, "封盘参数超出周期");
    const periods = list.map((r) => r.period);
    const prior = await rows(
      c,
      `SELECT p.period,p.state,p.site_generated,r.digits FROM periods p LEFT JOIN draw_results r ON p.game=r.game AND p.period=r.period WHERE p.game=? AND p.period IN (${periods.map(() => "?").join(",")}) FOR UPDATE`,
      [code, ...periods],
    );
    const existing = new Map(prior.map((p) => [p.period, p]));
    const adds = [],
      updates = [],
      results = [];
    for (const r of list) {
      const old = existing.get(r.period);
      check(
        !old ||
          (!old.site_generated &&
            old.state !== "void" &&
            (!old.digits || old.digits === r.digits)),
        "开奖结果冲突",
      );
      if (old?.digits) continue;
      // 供应商返回公布时间可能比计划开奖晚数秒。已排期的记录保留原开封盘时间。
      const draw = r.planned ?? Math.round(r.at / 30000) * 30000;
      if (!old)
        adds.push([
          code,
          r.period,
          new Date(draw - step + 4000),
          new Date(draw - lead),
          new Date(draw),
          "drawn",
        ]);
      else updates.push(r.period);
      results.push([
        code,
        r.period,
        r.digits,
        "byw-" + ids[game],
        r.period,
        new Date(r.at),
      ]);
    }
    // 整日补采使用批量写入，减少远程库往返次数及持锁时间。
    if (adds.length)
      await c.query(
        "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES ?",
        [adds],
      );
    if (updates.length)
      await c.query(
        "UPDATE periods SET state='drawn' WHERE game=? AND period IN (?)",
        [code, updates],
      );
    if (results.length)
      await c.query(
        "INSERT INTO draw_results(game,period,digits,source_code,source_period,published_at) VALUES ?",
        [results],
      );
    if (next && next.draw > now) {
      const opens = next.draw - step + 4000,
        closes = next.draw - lead;
      await rows(
        c,
        `INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE period=period`,
        [
          code,
          next.period,
          new Date(opens),
          new Date(closes),
          new Date(next.draw),
          now < opens ? "scheduled" : now < closes ? "open" : "closed",
        ],
      );
    }
    return true;
  });
}

/** 各正式接口独立唤醒、退避。配置版本变化时重新读取启用名单，旧请求在写入前再次校验。 */
export function createPcFeed(pool, now, notify, stats = {}, read = readApi) {
  let closed = false,
    version = 0,
    refreshAt = 0,
    loading = false,
    jobs = [];
  async function collect(job) {
    const { source: g } = job,
      game = g.game,
      code = drawGame(game),
      { delay, step } = timing(game);
    if (job.busy || now() < job.retry) return;
    job.busy = true;
    let log, error;
    try {
      const [prior] = await rows(
        pool,
        "SELECT period FROM draw_results WHERE game=? AND source_code=? ORDER BY published_at DESC LIMIT 1",
        [code, "byw-" + ids[game]],
      );
      const expected = prior
        ? String(Number(prior.period) + 1).padStart(prior.period.length, "0")
        : null;
      if (expected) {
        const [pending] = await rows(
          pool,
          "SELECT draw_at FROM periods WHERE game=? AND period=? AND site_generated=0 AND state IN ('scheduled','open','closed')",
          [code, expected],
        );
        if (
          pending &&
          +pending.draw_at + delay > now() &&
          +pending.draw_at - now() <= Math.max(step, 8 * 3600000)
        ) {
          job.retry = +pending.draw_at + delay;
          return;
        }
      }
      if (closed || !jobs.includes(job)) return;
      log = fetchLog(pool, now, "latest", null, expected);
      const body = await read(sourceUrl(g, "latest"));
      log.parsing();
      const batch = parsePcFeed(JSON.parse(body), now(), undefined, game);
      log.parsed(batch.list);
      const waiting =
        expected && Number(batch.list[0].period) < Number(expected);
      // 上游已滚动 nexttime 却还没公布上一期时，不能把旧期重新排到下个时段。
      if (waiting && prior.period === batch.list[0].period && batch.next) {
        const [old] = await rows(
          pool,
          "SELECT draw_at FROM periods WHERE game=? AND period=?",
          [code, expected],
        );
        if (old && +old.draw_at <= now()) batch.next = null;
      }
      const saved =
        !closed &&
        jobs.includes(job) &&
        (await savePcFeed(pool, g, batch, now()));
      log.done(saved);
      job.retry = now() + delay;
      if (!saved) return;
      job.failures = 0;
      if (batch.next) job.retry = batch.next.draw + delay;
      if (waiting) {
        log.waiting();
        return;
      }
      await notify(code);
    } catch (e) {
      error = e;
      job.retry =
        now() + Math.min(300000, delay * 2 ** Math.min(5, job.failures++));
      if (job.failures === 1)
        console.warn("正式开奖同步未完成，将自动重试", game);
    } finally {
      await log?.finish(error);
      job.busy = false;
    }
  }
  async function poll() {
    if (closed || loading) return;
    if (now() >= refreshAt) {
      loading = true;
      const generation = version;
      try {
        const sources = await activeSources(pool, "latest");
        if (closed || version !== generation) return;
        jobs = sources.map(
          (source) =>
            jobs.find(
              (j) =>
                j.source.game === source.game &&
                j.source.latest_draw_api === source.latest_draw_api &&
                j.source.dated_draw_api === source.dated_draw_api,
            ) ?? { source, failures: 0, retry: 0 },
        );
        refreshAt = now() + 60000;
      } catch {
        refreshAt = now() + 5000;
        stats.failures++;
        return;
      } finally {
        loading = false;
      }
    }
    await Promise.all(jobs.map(collect));
    stats.failures = Math.max(0, ...jobs.map((j) => j.failures));
  }
  return {
    poll,
    close() {
      closed = true;
    },
    reset() {
      version++;
      jobs = [];
      refreshAt = 0;
    },
  };
}
