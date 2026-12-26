import { randomUUID } from "node:crypto";
import { rows } from "./core.js";
import { createCycles } from "./game-cycle.js";
import { createPcFeed } from "./pc28-feed.js";
import { createHistoryJob } from "./draw-history.js";
import { settleManual, settlePcOrders } from "./pc-settlement.js";

const lock = "CONCAT('cq3d:lottery:',DATABASE())";
const unavailable = Object.freeze({
  state: "idle",
  phase: "开奖服务离线",
  period: null,
  deadline: null,
});

/** 独占连接持有数据库级命名锁。失去连接立即停止发布，禁止两个进程同时拉取。 */
export async function startLottery(pool, now = Date.now, autoTick = true) {
  const owner = await pool.getConnection();
  const [claim] = await rows(
    owner,
    "SELECT GET_LOCK(" + lock + ",0) acquired",
  ).catch((error) => {
    owner.destroy();
    throw error;
  });
  if (Number(claim.acquired) !== 1) {
    owner.release();
    throw Error("当前库已有开奖服务运行");
  }
  const instance = randomUUID(),
    started = now();
  let restart = false;
  const titles = {};
  const cycles = createCycles(pool, now, (g) => {
    titles[g.code] = g.title;
  });
  const stats = { last: null, failures: 0, gaps: null, page: null };
  const changes = [];
  let revision,
    timer,
    active,
    settling,
    stopped = false,
    serial = 0,
    draws = {},
    nextSettle = 0;
  /** 自动和手动派彩使用相同的会员刷新通知。 */
  function notifySettlement(ids) {
    changes.push({ serial: ++serial, ids: [...ids], at: now() });
    if (changes.length > 32) changes.shift();
  }
  /** 定时补扫已开奖的未结批次。 */
  function settle() {
    if (stopped || settling) return;
    nextSettle = now() + 15000;
    settling = settlePcOrders(pool, notifySettlement)
      .catch(() => console.error("结算扫描失败"))
      .finally(() => {
        settling = null;
      });
  }
  function afterDraws(code) {
    draws[code] = (draws[code] || 0) + 1;
    stats.last = now();
    settle();
  }
  const feed = createPcFeed(pool, now, afterDraws, stats);
  const history = createHistoryJob(pool, now, afterDraws, undefined, stats);
  const jobs = new Set();
  function run(job) {
    const pending = job.poll().finally(() => jobs.delete(pending));
    jobs.add(pending);
  }
  async function publish() {
    const [config] = await rows(
      owner,
      "SELECT revision,restart_target,restart_at,(SELECT id FROM manual_settlements WHERE state='pending' ORDER BY id LIMIT 1) manualId, IS_USED_LOCK(" +
        lock +
        ")=CONNECTION_ID() held FROM lottery_runtime WHERE id=1",
    );
    if (Number(config?.held) !== 1) throw Error("开奖锁失效");
    if (
      config.restart_target === instance &&
      now() - Number(config.restart_at) < 30000
    ) {
      // 不等待当前 tick 自身结束。入口在所有在途任务退出、锁释放后才启动下一进程。
      restart = true;
      void close();
      return;
    }
    if (revision === undefined) {
      const [last] = await rows(
        owner,
        "SELECT snapshot->'$.stats.last' lastAt FROM lottery_runtime WHERE id=1",
      );
      stats.last = last?.lastAt ?? null;
    }
    if (revision !== config.revision) {
      revision = config.revision;
      feed.reset();
      history.reset();
    }
    run(feed);
    run(history);
    // 独立执行，避免大批次等待钱包锁时阻塞心跳或重复拉取同一请求。
    if (config.manualId && !settling) {
      settling = settleManual(pool, config.manualId, notifySettlement)
        .catch(() => console.error("手动结算请求处理失败", config.manualId))
        .finally(() => {
          settling = null;
        });
    }
    if (now() >= nextSettle) settle();
    try {
      await cycles.tick();
    } catch {
      console.warn("部分彩种调度失败");
    }
    if (stopped) return;
    while (changes.length && now() - changes[0].at > 30000) changes.shift();
    const snapshot = {
      // 旧进程也有正常心跳，只有实际轮询持久请求的进程才能声明手动结算能力。
      manualSettlement: true,
      instance,
      started,
      revision,
      at: now(),
      cycles: cycles.list(),
      health: cycles.health(),
      titles,
      stats,
      changes,
      draws,
    };
    // 保存配置期间的旧轮次不得覆盖新版本。只保留一行快照。
    await rows(
      owner,
      "UPDATE lottery_runtime SET owner_id=CONNECTION_ID(),snapshot=?,restart_target=IF(restart_target=?,restart_target,NULL) WHERE id=1 AND revision=?",
      [JSON.stringify(snapshot), instance, revision],
    );
  }
  function tick() {
    if (stopped) return;
    if (!active)
      active = publish().finally(() => {
        active = null;
      });
    return active;
  }
  let closing;
  function close() {
    return (closing ??= shutdown());
  }
  async function shutdown() {
    stopped = true;
    clearInterval(timer);
    feed.close();
    history.close();
    await Promise.allSettled([active, settling, ...jobs]);
    try {
      await rows(owner, "SELECT RELEASE_LOCK(" + lock + ")");
    } catch {
      /* 断线时 MySQL 自动释放。 */
    }
    owner.destroy();
  }
  owner.on("error", () => {
    if (!stopped) void close();
  });
  try {
    await tick();
  } catch (error) {
    await close();
    throw error;
  }
  // 隔离测试使用手动时钟，避免真实定时器与模拟跳期交错发布。
  if (autoTick)
    timer = setInterval(
      () =>
        tick()?.catch(() => {
          console.error("开奖心跳写入失败");
          void close();
        }),
      1000,
    );
  return {
    tick,
    close,
    get restart() {
      return restart;
    },
    get stopped() {
      return stopped;
    },
  };
}

/** API 仅读取持锁者发布的有效快照。超时、调度失败及配置变更期间一律停止受理。 */
export function lotteryReader(pool, now, changed, settled, refresh) {
  let snapshot,
    owner,
    serial = 0,
    running;
  const states = new Map();
  const online = () => !!snapshot && Math.abs(now() - snapshot.at) <= 5000;
  function get(code) {
    const h = snapshot?.health[code];
    return online() && h && !h.failed && Math.abs(now() - h.last) <= 5000
      ? (states.get(code) ?? unavailable)
      : unavailable;
  }
  async function read() {
    const [r] = await rows(
      pool,
      "SELECT snapshot,revision,owner_id,IS_USED_LOCK(" +
        lock +
        ") holder FROM lottery_runtime WHERE id=1",
    );
    const next =
      r?.holder && String(r.holder) === String(r.owner_id) ? r.snapshot : null;
    const prior = snapshot;
    snapshot = next && next.revision === r.revision ? next : null;
    if (owner !== r?.owner_id) {
      serial = 0;
      owner = r?.owner_id;
    }
    for (const code of new Set([
      ...states.keys(),
      ...Object.keys(snapshot?.cycles ?? {}),
    ])) {
      const prev = states.get(code);
      const current = snapshot?.cycles[code];
      states.set(code, current);
      const value = get(code);
      if (JSON.stringify(prev) === JSON.stringify(value))
        states.set(code, prev);
      else {
        states.set(code, value);
        changed({ code, title: (snapshot ?? prior)?.titles[code] }, value);
      }
    }
    for (const batch of snapshot?.changes ?? []) {
      if (batch.serial > serial) {
        settled(new Set(batch.ids));
        serial = batch.serial;
      }
    }
    // 仅刷新本次有新结果的房间，兼容旧工作进程的数字版快照。
    const draws =
      typeof snapshot?.draws === "number"
        ? { pc28: snapshot.draws }
        : snapshot?.draws;
    for (const [code, serial] of Object.entries(draws || {})) {
      const old =
        typeof prior?.draws === "number" ? prior.draws : prior?.draws?.[code];
      if (serial === old && prior?.instance === snapshot.instance) continue;
      refresh(code);
      if (code === "pc28") refresh("ca3d");
    }
  }
  function tick() {
    if (!running)
      running = read().finally(() => {
        running = null;
      });
    return running;
  }
  async function reload() {
    if (running) await running;
    await tick();
  }
  /** 在扣款事务持锁后再次检查当前发布者与配置版本，避免读缓存的一个轮询周期内误受理。 */
  async function forOrder(connection, code) {
    const [valid] = await rows(
      connection,
      "SELECT IS_USED_LOCK(" +
        lock +
        ") holder FROM lottery_runtime WHERE id=1 AND owner_id=? AND revision=? LOCK IN SHARE MODE",
      [owner ?? null, snapshot?.revision ?? null],
    );
    return valid?.holder && String(valid.holder) === String(owner)
      ? get(code)
      : unavailable;
  }
  return {
    tick,
    reload,
    get,
    online,
    forOrder,
    stats: () => ({ ...snapshot?.stats, at: snapshot?.at, online: online() }),
    health: () => snapshot?.health ?? {},
    list: () =>
      Object.fromEntries([...states.keys()].map((code) => [code, get(code)])),
  };
}
