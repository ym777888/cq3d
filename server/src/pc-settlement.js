import { knownPcChoice } from "./pc-order.js";
import { rows, transaction } from "./core.js";

/** 从正式三球得到各玩法命中集合。球位保留原顺序，顺子按三个不同数字的跨度判断。 */
export function pcWinners(digits) {
  if (!/^[0-9]{3}$/.test(digits) || typeof digits !== "string")
    throw Error("开奖数字无效");
  const balls = Array.from(digits, Number),
    [a, b, c] = balls,
    sum = a + b + c;
  const side = sum < 14 ? "小" : "大",
    parity = sum % 2 ? "单" : "双";
  const main = new Set([side, parity, side + parity]);
  if (sum <= 5) main.add("极小");
  if (sum >= 22) main.add("极大");
  main.add(
    [1, 2, 7, 8, 12, 13, 18, 19, 23, 24].includes(sum)
      ? "红波"
      : [0, 5, 6, 11, 16, 17, 21, 22, 27].includes(sum)
        ? "绿波"
        : "蓝波",
  );
  main.add(a === c ? "和" : a > c ? "庄" : "闲");
  if (a === b) main.add("庄对");
  if (b === c) main.add("闲对");
  const count = new Set(balls).size;
  if (count === 1) main.add("豹子");
  else if (count === 2) main.add("对子");
  else if (Math.max(...balls) - Math.min(...balls) === 2) main.add("顺子");
  const keys = new Set([
    "和值/" + sum,
    ...Array.from(main, (v) => "主势盘/" + v),
  ]);
  balls.forEach((n, i) => {
    for (const v of [n, n >= 5 ? "大" : "小", n % 2 ? "单" : "双"])
      keys.add("定位/第" + (i + 1) + "球 " + v);
  });
  return keys;
}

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
 JOIN periods p ON p.game=b.game AND p.period=b.period
 JOIN draw_results d ON d.game=p.game AND d.period=p.period
 JOIN ledger_entries debit ON debit.batch_id=b.id AND debit.member_id=b.member_id AND debit.event_key=CONCAT('debit:',b.id) AND debit.kind='debit'
 WHERE b.game='pc28' AND p.state='drawn' AND p.site_generated=0
 AND d.source_code='byw-130' AND d.source_period=p.period
 AND d.published_at<=UTC_TIMESTAMP(3) AND p.draw_at<=UTC_TIMESTAMP(3)
 AND EXISTS(SELECT 1 FROM orders o WHERE o.batch_id=b.id AND o.state='pending')`;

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
      "SELECT d.digits,-debit.delta AS stake" +
        eligible +
        " AND b.id=? AND b.member_id=? FOR SHARE",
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
    const winners = pcWinners(draw.digits);
    let balance = units(wallet.balance, 2);
    for (const line of lines) {
      if (line.state !== "pending") continue;
      if (!knownPcChoice(line.play, line.option_key)) throw Error("未知玩法");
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
    return true;
  });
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
        console.error("PC28 结算批次失败", batch.id, e.code || e.name);
      }
    }
    if (changed.size) notify(changed);
    if (batches.length < 100) break;
  }
  return { settled, failed };
}
