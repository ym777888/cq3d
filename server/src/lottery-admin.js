import { setTimeout as delay } from "node:timers/promises";
import { readyForSettlement } from "./pc-settlement.js";
import { check, rows, transaction } from "./core.js";

/** 单次采集只保存白名单摘要，不记录 URL、响应正文、异常原文或上游账号。 */
export function fetchLog(pool, now, kind, date = null, expected = null) {
  const start = now();
  let outcome = "request",
    list = [];
  return {
    parsing() {
      outcome = "invalid";
    },
    parsed(items) {
      list = items;
      outcome = "save";
    },
    waiting() {
      outcome = "waiting";
    },
    done(saved = true) {
      outcome = saved ? "ok" : "ignored";
    },
    async finish(error) {
      if (error && /冲突/.test(error.message)) outcome = "conflict";
      const first = list[0],
        end = now();
      try {
        await rows(
          pool,
          "INSERT INTO lottery_fetch_logs(fetched_at,kind,outcome,query_day,period,digits,row_count,duration_ms,expected_period) VALUES(?,?,?,?,?,?,?,?,?)",
          [
            new Date(end),
            kind,
            outcome,
            date,
            first?.period ?? null,
            first?.digits ?? null,
            list.length,
            Math.max(0, end - start),
            expected,
          ],
        );
      } catch {
        console.warn("采集日志写入失败");
      }
    },
  };
}

/** 只接受当前持锁进程的心跳。即使 API 缓存未刷新，停机和切换也不能误报成功。 */
async function status(c, now, lock = false) {
  const [r] = await rows(
    c,
    "SELECT owner_id, IS_USED_LOCK(CONCAT('cq3d:lottery:',DATABASE())) holder,snapshot,restart_at,restart_target FROM lottery_runtime WHERE id=1" +
      (lock ? " FOR UPDATE" : ""),
  );
  const s = r?.snapshot;
  const online =
    !!r?.holder &&
    String(r.holder) === String(r.owner_id) &&
    !!s?.instance &&
    Math.abs(now - s.at) <= 5000;
  const pending = !!r?.restart_target && now - Number(r.restart_at) < 30000;
  return {
    online,
    manualSettlement: online && s.manualSettlement === true,
    pending,
    instance: s?.instance ?? null,
    started: s?.started ?? null,
    heartbeat: s?.at ?? null,
    last: s?.stats?.last ?? null,
    failures: s?.stats?.failures ?? 0,
    gaps: s?.stats?.gaps ?? null,
    days: s?.stats?.days ?? null,
    // 只投影运行摘要，配置密文和接口地址均不进入管理端状态列表。
    games: online
      ? Object.entries(s.cycles)
          .filter(([, c]) => c.phase !== "已停用")
          .map(([code, c]) => ({
            title: s.titles?.[code] || code,
            phase: c.phase,
            period: c.period,
            feed: !!c.feed,
          }))
      : [],
    phase: online ? s.cycles.pc28?.phase : null,
    period: online ? s.cycles.pc28?.period : null,
  };
}

/** 管理员查看最近的开奖服务快照和采集日志。固定每页 20 条，日志与业务审计分开。 */
export async function lotteryStatus(
  pool,
  now,
  { kind = "", result = "", page = 1 },
) {
  check(
    ["", "latest", "date", "page"].includes(kind) &&
      ["", "ok", "failed", "ignored", "waiting"].includes(result) &&
      Number.isSafeInteger(page) &&
      page >= 1 &&
      page <= 100000,
    "无效的日志筛选",
  );
  const where = ["fetched_at>=UTC_TIMESTAMP(3)-INTERVAL 15 DAY"],
    args = [];
  if (kind) {
    where.push("kind=?");
    args.push(kind);
  }
  if (result === "failed")
    where.push("outcome NOT IN ('ok','ignored','waiting')");
  else if (result) {
    where.push("outcome=?");
    args.push(result);
  }
  const from = " FROM lottery_fetch_logs WHERE " + where.join(" AND ");
  const [service, [count], logs] = await Promise.all([
    status(pool, now()),
    rows(pool, "SELECT COUNT(*) total" + from, args),
    rows(
      pool,
      "SELECT id,DATE_FORMAT(fetched_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') time,kind,outcome,query_day dayKey,expected_period expectedPeriod,period,digits,row_count records,duration_ms duration" +
        from +
        " ORDER BY id DESC LIMIT 20 OFFSET " +
        (page - 1) * 20,
      args,
    ),
  ]);
  return { service, now: now(), total: Number(count.total), logs };
}

/** 请求绑定页面所见实例，在行锁内核对心跳并登记审计，不允许传入命令、路径或 PID。 */
export function requestRestart(pool, now, operator, instance) {
  return transaction(pool, async (c) => {
    const at = now(),
      service = await status(c, at, true);
    check(service.online, "开奖服务离线，请检查服务器启动进程", 409);
    check(
      !service.pending && service.instance === instance,
      "服务正在重启或实例已切换，请刷新",
      409,
    );
    await rows(
      c,
      "UPDATE lottery_runtime SET restart_target=?,restart_at=? WHERE id=1",
      [instance, at],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref) VALUES(?,'请求重启','开奖服务')",
      [operator],
    );
    return { accepted: true };
  });
}

/**
 * 按选中的明细定位主单，锁住主单串行检查重复请求。
 * @param orderId 管理员选中的未结明细编号
 * @returns 开奖进程确认的结果，等待超时只返回排队状态
 */
export async function requestSettlement(pool, now, operator, orderId) {
  check(/^[1-9]\d{0,19}$/.test(String(orderId)), "注单编号无效");
  const requestId = await transaction(pool, async (c) => {
    const [order] = await rows(
      c,
      "SELECT b.id,o.state FROM orders o JOIN order_batches b ON b.id=o.batch_id WHERE o.id=? FOR UPDATE",
      [String(orderId)],
    );
    check(
      order?.state === "pending",
      "注单不存在、已撤销或已结算，请刷新",
      409,
    );
    const [existing] = await rows(
      c,
      "SELECT id FROM manual_settlements WHERE batch_id=? AND state='pending'",
      [order.id],
    );
    // 心跳在线不代表当前运行的代码能消费请求。升级期间保留旧请求，不重复入队。
    const service = await status(c, now());
    check(service.online, "开奖服务离线，请恢复服务后重试", 409);
    check(
      service.manualSettlement,
      existing
        ? "主单已排队，当前开奖进程未声明支持手动结算。请更新并重启开奖服务，无需重复提交"
        : "当前开奖进程未声明支持手动结算，请先更新并重启开奖服务",
      409,
    );
    if (existing) return existing.id;
    check(
      await readyForSettlement(c, order.id),
      "尚无可用的正式开奖结果，或期次、来源、扣款流水不匹配",
      409,
    );
    const result = await rows(
      c,
      "INSERT INTO manual_settlements(batch_id,operator_id) VALUES(?,?)",
      [order.id, operator],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref) VALUES(?,'请求手动结算',?)",
      [operator, "主单 M" + order.id],
    );
    return result.insertId;
  });
  // 释放连接和业务锁后等待回执。客户端断开不撤销已经受理的请求。
  for (let i = 0; i < 10; i++) {
    await delay(500);
    const [result] = await rows(
      pool,
      "SELECT state,message FROM manual_settlements WHERE id=?",
      [requestId],
    );
    if (result.state !== "pending") return result;
  }
  return {
    state: "pending",
    message: "已提交开奖服务，尚未收到结算结果，请稍后刷新核对",
  };
}
