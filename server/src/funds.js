import { checkWithdrawal } from "./parameters.js";
import { check, rows, transaction } from "./core.js";

const kinds = ["deposit", "withdraw"];
const states = ["pending", "approved", "rejected"];

/** 账本只记录可用与冻结的增减。实际线下转账由审核人员核对。 */
async function post(c, request, kind) {
  const { id, member_id: member, amount } = request;
  const delta =
    kind === "withdraw_hold"
      ? "-" + amount
      : kind === "withdraw"
        ? "0"
        : amount;
  const frozen =
    kind === "withdraw_hold" ? amount : kind === "deposit" ? "0" : "-" + amount;
  await rows(
    c,
    "INSERT INTO wallets(member_id) VALUES(?) ON DUPLICATE KEY UPDATE revision=revision",
    [member],
  );
  // 同下单、调账共用钱包行锁。使用十进制定点运算，审核通过时不再扣可用额。
  const [w] = await rows(
    c,
    "SELECT balance+CAST(? AS DECIMAL(18,2)) AS after_amount FROM wallets WHERE member_id=? FOR UPDATE",
    [delta, member],
  );
  check(!w.after_amount.startsWith("-"), "可用余额不足");
  check(w.after_amount.split(".")[0].length <= 16, "余额超出范围");
  await rows(
    c,
    "UPDATE wallets SET balance=?, revision=revision+1 WHERE member_id=?",
    [w.after_amount, member],
  );
  await rows(
    c,
    "INSERT INTO ledger_entries(member_id,event_key,kind,delta,frozen_delta,balance_after) VALUES(?,?,?,?,?,?)",
    [
      member,
      "fund:" + id + (kind === "withdraw_hold" ? ":hold" : ""),
      kind,
      delta,
      frozen,
      w.after_amount,
    ],
  );
}

/** 同一会员的提交在会员行串行处理。网络重试复用申请号，不能改变原金额或重复冻结。 */
export async function requestFunds(
  pool,
  user,
  { kind, amount, remark = "", requestKey },
) {
  check(kinds.includes(kind), "申请类型无效");
  check(
    typeof amount === "string" &&
      /^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(amount) &&
      /[1-9]/.test(amount),
    "请输入正数金额，最多两位小数",
  );
  check(typeof remark === "string" && remark.length <= 200, "备注最多 200 字");
  check(
    typeof requestKey === "string" && /^[a-f0-9]{32}$/.test(requestKey),
    "申请标识无效",
  );
  const [whole, fraction = ""] = amount.split(".");
  const value = whole + "." + fraction.padEnd(2, "0");
  return transaction(pool, async (c) => {
    const [member] = await rows(
      c,
      "SELECT state FROM members WHERE id=? FOR UPDATE",
      [user.id],
    );
    check(member?.state === "active", "会员状态异常", 403);
    const [existing] = await rows(
      c,
      "SELECT id,kind,amount,remark FROM fund_requests WHERE member_id=? AND request_key=? FOR UPDATE",
      [user.id, requestKey],
    );
    if (existing) {
      check(
        existing.kind === kind &&
          existing.amount === value &&
          existing.remark === remark.trim(),
        "申请已存在，请查看记录",
        409,
      );
      return { id: String(existing.id) };
    }
    if (kind === "withdraw") await checkWithdrawal(c, user.id, value);
    const result = await rows(
      c,
      "INSERT INTO fund_requests(member_id,request_key,kind,amount,remark) VALUES(?,?,?,?,?)",
      [user.id, requestKey, kind, value, remark.trim()],
    );
    const id = String(result.insertId);
    if (kind === "withdraw")
      await post(c, { id, member_id: user.id, amount: value }, "withdraw_hold");
    return { id };
  });
}

/** 审核只接受最终决定与说明。金额和会员从加锁的申请读取，审核、流水及审计同时提交。 */
export async function reviewFunds(pool, operator, { id, state, note = "" }) {
  check(typeof id === "string" && /^[1-9]\d{0,19}$/.test(id), "申请编号无效");
  check(["approved", "rejected"].includes(state), "审核状态无效");
  check(
    typeof note === "string" &&
      note.length <= 200 &&
      (state === "approved" || note.trim()),
    "请填写拒绝原因，最多 200 字",
  );
  return transaction(pool, async (c) => {
    const [request] = await rows(
      c,
      "SELECT id,kind,member_id,amount,state FROM fund_requests WHERE id=? FOR UPDATE",
      [id],
    );
    check(request, "申请不存在", 404);
    check(request.state === "pending", "该申请已经审核，请刷新记录", 409);
    const approved = state === "approved";
    if (approved || request.kind === "withdraw")
      await post(c, request, approved ? request.kind : "withdraw_release");
    await rows(
      c,
      "UPDATE fund_requests SET state=?,reviewer_id=?,review_note=?,reviewed_at=UTC_TIMESTAMP(3) WHERE id=?",
      [state, operator, note.trim(), id],
    );
    const action =
      (request.kind === "deposit" ? "充值" : "提现") +
      (approved ? "通过" : "拒绝");
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,?,?,?)",
      [
        operator,
        action,
        "fund:" + id,
        JSON.stringify({ amount: request.amount, state }),
      ],
    );
    return { ok: true };
  });
}

/** 按申请编号倒序翻页。会员身份由会话限定，审核人仅对后台可见。 */
export async function listFunds(pool, user, { kind, state, before, login }) {
  const admin = !user;
  const where = [],
    params = [];
  if (!admin) {
    where.push("f.member_id=?");
    params.push(user.id);
  } else if (login) {
    check(typeof login === "string" && login.length <= 32, "会员账号无效");
    where.push("m.login=?");
    params.push(login);
  }
  if (kind) {
    check(kinds.includes(kind), "类型无效");
    where.push("f.kind=?");
    params.push(kind);
  }
  if (state) {
    check(states.includes(state), "状态无效");
    where.push("f.state=?");
    params.push(state);
  }
  if (before) {
    check(
      typeof before === "string" && /^[1-9]\d{0,19}$/.test(before),
      "分页参数无效",
    );
    where.push("f.id<?");
    params.push(before);
  }
  const list = await rows(
    pool,
    `SELECT f.id,f.kind,f.state,f.amount,f.remark,f.review_note AS note,
 DATE_FORMAT(f.created_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') AS created,
 DATE_FORMAT(f.reviewed_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') AS reviewed
 ${admin ? ",m.login,o.login AS reviewer" : ""}
 FROM fund_requests f ${admin ? "JOIN members m ON m.id=f.member_id LEFT JOIN operators o ON o.id=f.reviewer_id" : ""}
 ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY f.id DESC LIMIT 21`,
    params,
  );
  return { items: list.slice(0, 20), more: list.length > 20 };
}
