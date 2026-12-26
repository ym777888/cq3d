import { dayPlan, plannedPeriod } from "./draw-plan.js";
import { activeSources, drawGame, sourceUrl, timing } from "./draw-source.js";
import { fetchLog } from "./lottery-admin.js";
import { rows, transaction } from "./core.js";
import { readApi } from "./draw-api.js";
import { parsePcFeed, savePcFeed } from "./pc28-feed.js";

const day = 86400000,
  offset = 28800000;
const dateKey = (ms) =>
  new Date(ms + offset).toISOString().slice(0, 10).replaceAll("-", "");
/** 北京时间今天及前十四个自然日，查询、补采、清理使用相同边界。 */
export function historyStart(now) {
  return Math.floor((now + offset) / day) * day - offset - 14 * day;
}

/** 只清理过期开奖记录和无关联的旧排期。未结算所需的开奖号码留到结算完成后再清理。 */
export async function pruneDraws(pool, now) {
  const cutoff = new Date(historyStart(now));
  return transaction(pool, async (c) => {
    const results = await rows(
      c,
      `DELETE r FROM draw_results r
 WHERE r.published_at<? AND NOT EXISTS(
 SELECT 1 FROM order_batches b JOIN orders o ON o.batch_id=b.id
 WHERE IF(b.game='ca3d','pc28',b.game)=r.game AND b.period=r.period AND o.state='pending')`,
      [cutoff],
    );
    const periods = await rows(
      c,
      `DELETE p FROM periods p
 WHERE p.draw_at<? AND NOT EXISTS(SELECT 1 FROM draw_results r WHERE r.game=p.game AND r.period=p.period)
 AND NOT EXISTS(SELECT 1 FROM order_batches b WHERE b.game=p.game AND b.period=p.period)
 AND NOT EXISTS(SELECT 1 FROM chat_messages m WHERE m.game=p.game AND m.period=p.period)`,
      [cutoff],
    );
    return { results: results.affectedRows, periods: periods.affectedRows };
  });
}

/** 完整日期缺失、两端残缺、夹在相邻期号间的缺口以及已到期但无结果的正式期次都要核查。 */
export function missingDates(records, now, source) {
  const { step, daily } = timing(source);
  const start = historyStart(now),
    dates = new Set(),
    bounds = new Map();
  if (source.collection?.numbering === "date3") {
    const plan = dayPlan(source);
    // 每日重编期号，按实际应开奖时刻核对缺口，休市不补采。
    const known = new Set(
      records.filter((r) => r.digits).map((r) => String(r.period)),
    );
    for (let t = start; t <= now; t += day)
      for (let i = 1; i <= plan.count; i++) {
        const { period, draw } = plannedPeriod(plan, t, i);
        if (draw + Math.max(60000, (source.collection.delay ?? 5) * 1000) > now)
          break;
        if (!known.has(period)) {
          dates.add(dateKey(t));
          break;
        }
      }
    return [...dates].reverse();
  }
  // 同日窗口按当地首末期和休市前后两段逐一核对，连续期号仍检查内部跳号。
  const windows =
    source.start &&
    source.end &&
    source.start < source.end &&
    ["Asia/Shanghai", "Asia/Taipei"].includes(source.zone)
      ? dayPlan(source).segments
      : null;
  let prev;
  for (const r of records) {
    const at = +r.at,
      key = dateKey(at);
    if (at < start || at > now) continue;
    if (!r.digits) {
      if (at <= now - 60000) dates.add(key);
      continue;
    }
    // 按期号扫描时，补发期次的实际发布时间可能略早于上一期。
    const edge = bounds.get(key) ?? { first: at, last: at };
    edge.first = Math.min(edge.first, at);
    edge.last = Math.max(edge.last, at);
    bounds.set(key, edge);
    if (windows) {
      const ms = (at + offset) % day;
      const part = windows.findIndex(
        (v) => ms > v.start && ms <= v.end + Math.min(step, 180000),
      );
      if (part >= 0) {
        const id = key + "/" + part;
        const bound = bounds.get(id) ?? { first: at, last: at };
        bounds.set(id, {
          first: Math.min(bound.first, at),
          last: Math.max(bound.last, at),
        });
      }
    }
    if (
      !daily &&
      prev &&
      dateKey(+prev.at).slice(0, 4) === key.slice(0, 4) &&
      at - Number(prev.at) < day &&
      +r.period > +prev.period + 1
    ) {
      dates.add(dateKey(+prev.at));
      dates.add(key);
    }
    prev = r;
  }
  // 日彩仅查结束日期。同日分段只核对已到期窗口，跨日源检查北京时间零点两侧。
  for (let t = start; t <= now; t += day) {
    const key = dateKey(t),
      edge = bounds.get(key);
    if (daily) {
      if (!edge && t + day <= now) dates.add(key);
      continue;
    }
    if (windows) {
      windows.forEach((w, i) => {
        const first = t + w.start + step,
          last = t + w.end,
          bound = bounds.get(key + "/" + i);
        const grace = Math.min(180000, step * 0.6);
        if (
          now >= first + grace &&
          (!bound ||
            bound.first >= first + step ||
            Math.min(now, last) - bound.last > step + grace ||
            (now >= last + grace && bound.last < last - step * 0.8))
        )
          dates.add(key);
      });
      continue;
    }
    if (
      !edge ||
      edge.first - t > step + 30000 ||
      (t + day <= now && t + day - edge.last > step + 30000)
    )
      dates.add(key);
    // 最新源断线时，最后一个完整期次之后可能根本没有排期可供比对。
    if (edge && key === dateKey(now) && now - edge.last > step + 150000)
      dates.add(key);
  }
  return [...dates].sort().reverse();
}

/** 只对已启用且经过正式协议验证的日期接口补录。补录不预排未来期次。 */
export async function historyPlan(pool, now, stats = {}) {
  const sources = await activeSources(pool, "date", dateKey(now));
  stats.gaps = stats.days = sources.length ? 0 : null;
  const jobs = [];
  for (const source of sources) {
    const code = drawGame(source.game);
    const records = await rows(
      pool,
      `SELECT p.period,COALESCE(r.published_at,p.draw_at) AS at,r.digits FROM periods p
 LEFT JOIN draw_results r ON r.game=p.game AND r.period=p.period
 WHERE p.game=? AND p.site_generated=0 AND p.state<>'void' AND p.draw_at>=? AND p.draw_at<=?
 ORDER BY CAST(p.period AS UNSIGNED),p.period`,
      [code, new Date(historyStart(now) - 60000), new Date(now)],
    );
    const dates = missingDates(records, now, source);
    const { daily } = timing(source);
    // 完全缺失的日期无法可靠推断总期数，单独统计待核查日期。
    let previous;
    stats.days += dates.length;
    for (const record of records) {
      if (+record.at < historyStart(now) || +record.at > now) continue;
      if (!record.digits && +record.at <= now - 60000) stats.gaps++;
      if (
        previous &&
        (source.collection?.numbering !== "date3" ||
          dateKey(+previous.at) === dateKey(+record.at)) &&
        !daily &&
        dateKey(+previous.at).slice(0, 4) === dateKey(+record.at).slice(0, 4) &&
        +record.period > +previous.period + 1
      )
        stats.gaps += Number(record.period) - Number(previous.period) - 1;
      previous = record;
    }
    for (const date of dates)
      jobs.push({ date, source, key: source.game + "/" + date });
  }
  return jobs.sort((a, b) => b.date.localeCompare(a.date));
}

const canadaPage = "https://www.byw.bet/lottery/canada-pc28.html";

/** 页面由图片显示球号，按行提取可核实的期号、发布时间与和值，绝不从和值推算三球。 */
export function pageRows(html) {
  const results = new Map();
  for (const row of html.split(/<\/tr>/i)) {
    const period = row.match(
      /<td class="issue block">([0-9]{6,12})<\/td>/,
    )?.[1];
    const time = row.match(/<td class="time block">([0-9 :-]{19})<\/td>/)?.[1];
    const sum = row.match(
      /<td class="col-sum-group col-sum-total">([0-9]{1,2})<\/td>/,
    )?.[1];
    const at = Date.parse(time?.replace(" ", "T") + "+08:00");
    if (period && Number.isFinite(at) && +sum <= 27)
      results.set(period, { at, sum: +sum });
  }
  if (!results.size) throw Error("无法解析开奖页");
  return results;
}

/** 网页只覆盖近期。能对应的期次须同时满足期号、时间和和值，冲突不进入派奖。 */
export function verifyPage(page, batch) {
  for (const r of batch.list) {
    const row = page?.get(r.period);
    if (
      row &&
      (Math.abs(row.at - r.at) > 30000 ||
        row.sum !== [...r.digits].reduce((a, b) => a + Number(b), 0))
    )
      throw Error("网页与日期接口冲突");
  }
}

/** 历史查询和实时查询独立执行。每次只查一天，失败日期独立退避，避免占用实时开奖轮询。 */
export function createHistoryJob(
  pool,
  now,
  notify,
  read = readApi,
  stats = {},
) {
  let closed = false,
    busy = false,
    nextClean = 0,
    nextScan = 0,
    queue = [],
    cleaned = "",
    generation = 0;
  const cooldown = new Map(),
    nextRead = new Map();
  async function poll() {
    if (closed || busy) return;
    const at = now(),
      today = dateKey(at),
      version = generation;
    if ((cleaned === today || at < nextClean) && at < nextScan && !queue.length)
      return;
    busy = true;
    let log, failure;
    try {
      if (cleaned !== today && at >= nextClean) {
        nextClean = at + 60000;
        await pruneDraws(pool, at);
        await rows(
          pool,
          "DELETE FROM lottery_fetch_logs WHERE fetched_at < ?",
          [new Date(at - 15 * day)],
        );
        cleaned = today;
        nextScan = 0;
      }
      if (at >= nextScan) {
        nextScan = at + 60000;
        const plan = await historyPlan(pool, at, stats);
        if (closed || version !== generation) return;
        queue = plan.filter(({ key }) => at >= (cooldown.get(key) || 0));
        for (const key of cooldown.keys())
          if (key.slice(-8) < dateKey(historyStart(at))) cooldown.delete(key);
      }
      // 每个数据源分别限频，等待中的彩种不阻塞其他任务。
      const index = queue.findIndex(
        (job) => at >= (nextRead.get(drawGame(job.source.game)) || 0),
      );
      if (index < 0) return;
      const [{ date, source, key }] = queue.splice(index, 1);
      if (date < dateKey(historyStart(at))) return;
      nextRead.set(drawGame(source.game), at + 16000);
      cooldown.set(key, at + 300000);
      const url = sourceUrl(source, "date", date);
      if (!url) return;
      let page;
      if (
        drawGame(source.game) === "pc28" &&
        source.official_draw_url === canadaPage &&
        date >= dateKey(at - day)
      ) {
        const web = fetchLog(pool, now, "page", date);
        try {
          const html = await read(new URL(canadaPage));
          web.parsing();
          page = pageRows(html);
          web.parsed([...page.keys()].map((period) => ({ period })));
          web.done();
          stats.page = now();
          stats.pageFailed = false;
        } catch {
          // 网页不可达或改版时，继续使用正式日期接口，避免扩大遗漏。
          stats.pageFailed = true;
        } finally {
          await web.finish();
        }
      }
      if (closed || version !== generation) return;
      log = fetchLog(pool, now, "date", date);
      const body = await read(url);
      log.parsing();
      const batch = parsePcFeed(JSON.parse(body), now(), date, source);
      log.parsed(batch.list);
      if (
        closed ||
        version !== generation ||
        date < dateKey(historyStart(now()))
      ) {
        log.done(false);
        return;
      }
      verifyPage(page, batch);
      const saved = await savePcFeed(pool, source, batch, now());
      log.done(saved);
      if (saved) {
        cooldown.set(key, at + (date === today ? 300000 : 3600000));
        stats.historyFailed = false;
        nextScan = 0; // 成功提交后及时更新监控中的缺期数。
        await notify(drawGame(source.game));
      }
    } catch (error) {
      failure = error;
      stats.historyFailed = true;
      console.warn("开奖历史维护失败，稍后重试", error.code || error.name);
    } finally {
      await log?.finish(failure);
      busy = false;
    }
  }
  return {
    poll,
    close() {
      closed = true;
    },
    reset() {
      generation++;
      nextScan = 0;
      queue = [];
      cooldown.clear();
    },
  };
}
