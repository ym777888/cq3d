import { check, rows } from "./core.js";

const offset = 8 * 3600000,
  day = 86400000;

/** 按北京时间生成左闭右开的查询区间，周一为每周首日。 */
export function reportRange(range, now) {
  const today = Math.floor((now + offset) / day) * day;
  const date = new Date(today);
  const month = (delta) =>
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + delta, 1);
  const ranges = new Map([
    ["today", [today, today + day]],
    ["yesterday", [today - day, today]],
    ["week", [today - ((date.getUTCDay() + 6) % 7) * day, today + day]],
    ["month", [month(0), today + day]],
    ["lastMonth", [month(-1), month(0)]],
  ]);
  check(ranges.has(range), "报表时间无效");
  return ranges.get(range).map((t) => new Date(t - offset));
}

/** 在一次数据库快照中按本人汇总。已结订单按结算日，充提及返水按实际账变日。 */
export async function personalReport(pool, memberId, range, now) {
  const [start, end] = reportRange(range, now);
  // 充提通过才有正式入账或冻结核销，不能把申请冻结和退回重复算作提现或收入。
  const [result] = await rows(
    pool,
    `SELECT totals.*,credits.*,payout+rebate-bet AS profit FROM (
    SELECT COALESCE(SUM(o.amount),0) AS bet, COALESCE(SUM(o.prize),0) AS payout
    FROM order_batches b JOIN orders o ON o.batch_id=b.id
    WHERE b.member_id=? AND o.state='settled' AND o.finished_at>=? AND o.finished_at<?
  ) AS totals CROSS JOIN (
    SELECT COALESCE(SUM(IF(kind='deposit',delta,0)),0) AS deposit,
      COALESCE(SUM(IF(kind='withdraw',-frozen_delta,0)),0) AS withdrawal,
      COALESCE(SUM(IF(kind='rebate',delta,0)),0) AS rebate
    FROM ledger_entries WHERE member_id=? AND created_at>=? AND created_at<?
      AND kind IN ('deposit','withdraw','rebate')
  ) AS credits`,
    [memberId, start, end, memberId, start, end],
  );
  return result;
}
