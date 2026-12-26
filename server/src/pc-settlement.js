import { playsFor } from "./play-registry.js";
export { pcWinners } from "./pc28-play.js";
import { ids } from "./byw.js";
import { knownPcChoice } from "./pc-order.js";
import { rows, transaction } from "./core.js";

/** 解析 MySQL DECIMAL 文本为定点整数，不允许浮点参与金额计算。 */
function units(text, scale) {
  const [whole, frac = ""] = String(text).split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(frac) || frac.length > scale)
    throw Error("金额精度无效");
  return BigInt(whole + frac.padEnd(scale, "0"));
}
const yuan = (cents) =>
  cents / 100n + "." + String(cents % 100n).padStart(2, "0");
/** 每张中奖子单独立四舍五入到分。赔率保留四位，返回含本金的整数分。 */
export function pcPrize(amount, odds) {
  return (units(amount, 2) * units(odds, 4) + 5000n) / 10000n;
}

/** 正式来源与期号必须一致。缺号、未来开奖、内部排期及未扣款的批次不参与。 */
const eligible = ` FROM order_batches b
 JOIN games g ON g.game=b.game
 JOIN periods p ON p.game=IF(b.game='ca3d','pc28',b.game) AND p.period=b.period
 JOIN periods own ON own.game=b.game AND own.period=b.period AND own.site_generated=0 AND own.state='drawn' AND own.draw_at=p.draw_at
 JOIN draw_results d ON d.game=p.game AND d.period=p.period
 JOIN ledger_entries debit ON debit.batch_id=b.id AND debit.member_id=b.member_id AND debit.event_key=CONCAT('debit:',b.id) AND debit.kind='debit'
 WHERE p.state='drawn' AND p.site_generated=0
 AND d.source_code=CASE IF(g.title='重庆时时彩','cqssc',b.game) ${Object.entries(
   ids,
 )
   .map(([game, type]) => `WHEN '${game}' THEN 'byw-${type}'`)
   .join(" ")} END AND d.source_period=p.period
 AND d.published_at<=UTC_TIMESTAMP(3) AND p.draw_at<=UTC_TIMESTAMP(3)
 AND EXISTS(SELECT 1 FROM orders o WHERE o.batch_id=b.id AND o.state='pending')`;

/** 核验指定主单已有正式开奖及扣款，管理员不能传入号码、金额或赔率。 */
export async function readyForSettlement(c, batchId) {
  const [batch] = await rows(c, "SELECT b.id" + eligible + " AND b.id=?", [
    batchId,
  ]);
  return !!batch;
}

/** 将处理结果和审计一起落库，失败只记录可公开的原因。 */
async function finishManual(c, batch, state, message) {
  const result = await rows(
    c,
    "UPDATE manual_settlements SET state=?,message=?,finished_at=UTC_TIMESTAMP(3) WHERE id=? AND state='pending'",
    [state, message, batch.requestId],
  );
  if (!result.affectedRows) return;
  await rows(
    c,
    "INSERT INTO audit_events(operator_id,action_code,target_ref,reason) VALUES(?,?,?,?)",
    [
      batch.operator_id,
      state === "done" ? "手动结算完成" : "手动结算失败",
      "主单 M" + batch.id,
      message,
    ],
  );
}

/** 先锁钱包，再锁定受理批次。锁后重读状态，多个调度器处理同一批次也只能入账一次。 */
async function settleBatch(pool, batch) {
  return transaction(pool, async (c) => {
    const [wallet] = await rows(
      c,
      "SELECT balance FROM wallets WHERE member_id=? FOR UPDATE",
      [batch.member_id],
    );
    const [draw] = await rows(
      c,
      "SELECT b.game,d.digits,-debit.delta AS stake" +
        eligible +
        " AND b.id=? AND b.member_id=? LOCK IN SHARE MODE",
      [batch.id, batch.member_id],
    );
    if (!draw) return false;
    const lines = await rows(
      c,
      "SELECT id,play,option_key,amount,odds_snapshot,state FROM orders WHERE batch_id=? ORDER BY id FOR UPDATE",
      [batch.id],
    );
    if (
      !wallet ||
      lines.reduce((sum, line) => sum + units(line.amount, 2), 0n) !==
        units(draw.stake, 2)
    )
      throw Error("扣款与订单不符");
    if (!lines.some((o) => o.state === "pending")) return false;
    const winners = playsFor(draw.game).winners(draw.digits);
    let balance = units(wallet.balance, 2);
    for (const line of lines) {
      if (line.state !== "pending") continue;
      if (!knownPcChoice(line.play, line.option_key, draw.game))
        throw Error("未知玩法");
      const won = winners.has(line.play + "/" + line.option_key);
      const prize = won ? pcPrize(line.amount, line.odds_snapshot) : 0n;
      const result = await rows(
        c,
        "UPDATE orders SET state='settled',prize=?,finished_at=UTC_TIMESTAMP(3) WHERE id=? AND state='pending'",
        [yuan(prize), line.id],
      );
      if (result.affectedRows !== 1) throw Error("订单状态已改变");
      if (prize > 0n) {
        balance += prize;
        await rows(
          c,
          "INSERT INTO ledger_entries(member_id,event_key,batch_id,order_id,kind,delta,balance_after,created_at) VALUES(?,?,?,?,?,?,?,UTC_TIMESTAMP(3))",
          [
            batch.member_id,
            "payout:" + line.id,
            batch.id,
            line.id,
            "payout",
            yuan(prize),
            yuan(balance),
          ],
        );
      }
    }
    await rows(
      c,
      "UPDATE wallets SET balance=?,revision=revision+1 WHERE member_id=?",
      [yuan(balance), batch.member_id],
    );
    // 手动结算成功回执和派彩同事务提交，防止入账成功却被标记为失败。
    if (batch.requestId)
      await finishManual(c, batch, "done", "已按正式开奖结果结算");
    return true;
  });
}

/** 由持有开奖锁的进程处理一个请求。失败回滚后保留未结注单，允许核对后再试。 */
export async function settleManual(pool, requestId, notify) {
  const [batch] = await rows(
    pool,
    "SELECT b.id,b.member_id,r.id requestId,r.operator_id FROM manual_settlements r JOIN order_batches b ON b.id=r.batch_id WHERE r.id=? AND r.state='pending'",
    [requestId],
  );
  if (!batch) return;
  let changed;
  try {
    changed = await settleBatch(pool, batch);
  } catch (err) {
    const message = [
      "扣款与订单不符",
      "未知玩法",
      "开奖数字无效",
      "金额精度无效",
    ].includes(err.message)
      ? err.message
      : "结算事务失败，请核对流水及开奖服务日志";
    console.error("手动结算失败", requestId, err.code || err.name);
    await transaction(pool, (c) => finishManual(c, batch, "failed", message));
    return;
  }
  if (changed) notify(new Set([String(batch.member_id)]));
  else
    await transaction(pool, (c) =>
      finishManual(
        c,
        batch,
        "failed",
        "注单已处理或开奖、扣款条件已变化，请刷新核对",
      ),
    );
}

/** 每轮按批次分页扫过已开奖的未结订单，单批失败保留原状，后续批次和下一轮可继续处理。 */
export async function settlePcOrders(pool, notify = () => {}) {
  let cursor = "0",
    settled = 0,
    failed = 0;
  for (;;) {
    const batches = await rows(
      pool,
      "SELECT b.id,b.member_id" +
        eligible +
        " AND b.id>? ORDER BY b.id LIMIT 100",
      [cursor],
    );
    const changed = new Set();
    for (const batch of batches) {
      cursor = batch.id;
      try {
        if (await settleBatch(pool, batch)) {
          settled++;
          changed.add(String(batch.member_id));
        }
      } catch (e) {
        failed++;
        console.error("结算批次失败", batch.id, e.code || e.name);
      }
    }
    if (changed.size) notify(changed);
    if (batches.length < 100) break;
  }
  return { settled, failed };
}
