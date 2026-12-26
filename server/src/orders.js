import { rows } from "./core.js";

/** 订单与账变只从正式表读取，赔率取下单快照，保留原始小数精度。省略会员编号时仅供已鉴权的管理端使用。 */
export async function records(pool, id) {
  const where = id == null ? "" : " WHERE b.member_id=?",
    args = id == null ? [] : [id];
  const data = await rows(
    pool,
    `SELECT o.id,b.id batch,m.login AS \`member\`,g.title game,b.period,b.source,COALESCE(b.tag,'') tag,
 CONCAT_WS(' · ',o.play,NULLIF(o.option_key,'')) content,o.amount,o.odds_snapshot AS odds,o.prize,o.state,
 DATE_FORMAT(b.created_at+INTERVAL 8 HOUR,'%Y/%m/%d %H:%i:%s') time,
 DATE_FORMAT(o.finished_at+INTERVAL 8 HOUR,'%Y/%m/%d %H:%i:%s') finished,
 COALESCE((SELECT SUM(delta) FROM ledger_entries l WHERE l.order_id=o.id AND l.kind='rebate'),0) rebate
 FROM orders o JOIN order_batches b ON o.batch_id=b.id JOIN members m ON m.id=b.member_id JOIN games g ON g.game=o.game${where} ORDER BY o.id DESC`,
    args,
  );
  const orders = data.map((r) => ({
    ...r,
    amount: Number(r.amount),
    prize: Number(r.prize),
    rebate: Number(r.rebate),
    date: r.time.slice(0, 10).replaceAll("/", "-"),
    status:
      r.state === "pending"
        ? "未结算"
        : r.state === "cancelled"
          ? "已撤销"
          : id == null
            ? "已结算"
            : Number(r.prize) > 0
              ? "已中奖"
              : "未中奖",
  }));
  // 操作人和内部原因仅在管理员查询中关联，会员端只看自身金额。
  const admin = id == null;
  const ledger = await rows(
    pool,
    `SELECT b.id,m.login AS \`member\`,b.kind,b.event_key,b.delta,b.frozen_delta,b.balance_after,b.order_id,b.batch_id,
 ${admin ? "b.balance_after-b.delta AS priorBalance,a.reason,op.login AS `operator`," : ""}
 DATE_FORMAT(b.created_at+INTERVAL 8 HOUR,'%Y/%m/%d %H:%i:%s') time
 FROM ledger_entries b JOIN members m ON m.id=b.member_id
 ${admin ? "LEFT JOIN audit_events a ON a.target_ref=b.event_key AND a.action_code IN ('调整余额','充值通过','提现通过','提现拒绝') LEFT JOIN operators op ON op.id=a.operator_id" : ""}${where} ORDER BY b.id DESC`,
    args,
  );
  return {
    orders,
    ledger: ledger.map((r) => ({
      id: r.id,
      member: r.member,
      time: r.time,
      date: r.time.slice(0, 10).replaceAll("/", "-"),
      type: {
        initial: "初始余额",
        debit: "扣款",
        refund: "退款",
        payout: "派奖",
        rebate: "退水",
        adjustment: "调整",
        deposit: "充值",
        withdraw_hold: "提现冻结",
        withdraw: "提现通过",
        withdraw_release: "提现退回",
      }[r.kind],
      change: Number(r.delta),
      frozenChange: Number(r.frozen_delta),
      fundId: r.event_key.startsWith("fund:") ? r.event_key.split(":")[1] : "",
      balance: Number(r.balance_after),
      note: r.order_id || (r.batch_id ? "注单 " + r.batch_id : ""),
      ...(admin
        ? {
            priorBalance: Number(r.priorBalance),
            operator: r.operator,
            reason: r.reason,
          }
        : {}),
    })),
  };
}
/** 未开钱包时可用余额为零，不发放默认额度。 */
export async function account(pool, id) {
  const [wallet] = await rows(
    pool,
    "SELECT balance,(SELECT COALESCE(SUM(amount),0) FROM fund_requests f WHERE f.member_id=w.member_id AND f.kind='withdraw' AND f.state='pending') frozen FROM wallets w WHERE member_id=?",
    [id],
  );
  return {
    balance: Number(wallet?.balance ?? 0),
    frozen: Number(wallet?.frozen ?? 0),
    ...(await records(pool, id)),
  };
}
/** 代理仅可查看绑定会员的已结消费。没有正式分成账本时不按当前比例倒推收入。 */
export async function report(pool, id) {
  const [agent] = await rows(
    pool,
    "SELECT login,invite_code code,rate_bp rate FROM agents WHERE id=?",
    [id],
  );
  const users = await rows(
    pool,
    `SELECT m.login,DATE_FORMAT(a.bound_at+INTERVAL 8 HOUR,'%Y-%m-%d') joined,COUNT(o.id) count,COALESCE(SUM(o.amount)*100,0) spent
 FROM agent_members a JOIN members m ON m.id=a.member_id LEFT JOIN order_batches b ON b.member_id=m.id AND b.created_at>=a.bound_at
 LEFT JOIN orders o ON o.batch_id=b.id AND o.state='settled' WHERE a.agent_id=? GROUP BY m.id,m.login,a.bound_at ORDER BY a.bound_at DESC`,
    [id],
  );
  return { agent, users, entries: [] };
}
