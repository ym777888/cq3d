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
