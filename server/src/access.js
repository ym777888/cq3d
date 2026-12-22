import {
  check,
  rows,
  validPassword,
  transaction,
  token,
  digest,
} from "./core.js";

/** 仅返回授权状态和近期调用，不提供令牌回显。 */
export async function accessStatus(pool, id) {
  const [grant] = await rows(
    pool,
    "SELECT DATE_FORMAT(expires_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i') expires FROM api_grants WHERE member_id=? AND enabled=1 AND expires_at>UTC_TIMESTAMP()",
    [id],
  );
  const calls = await rows(
    pool,
    "SELECT operation,DATE_FORMAT(called_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') time FROM member_api_calls WHERE member_id=? ORDER BY id DESC LIMIT 50",
    [id],
  );
  return { expires: grant?.expires || "", calls };
}

/** 自助开通仅授权本人数据只读访问。重新签发覆盖旧摘要，改密也撤销。 */
export async function grantAccess(pool, id, b) {
  if (b.action === "issue") {
    const [m] = await rows(
      pool,
      "SELECT password_hash FROM members WHERE id=?",
      [id],
    );
    check(await validPassword(b.password, m.password_hash), "密码错误");
    const key = token();
    await transaction(pool, async (c) => {
      const [locked] = await rows(
        c,
        "SELECT password_hash FROM members WHERE id=? FOR UPDATE",
        [id],
      );
      check(locked.password_hash === m.password_hash, "请重新登录", 401);
      await rows(
        c,
        "INSERT INTO api_grants(member_id,enabled,token_digest,expires_at) VALUES(?,1,?,UTC_TIMESTAMP()+INTERVAL 30 DAY) ON DUPLICATE KEY UPDATE enabled=1,token_digest=?,expires_at=UTC_TIMESTAMP()+INTERVAL 30 DAY",
        [id, digest(key), digest(key)],
      );
    });
    return { ...(await accessStatus(pool, id)), key };
  }
  if (b.action === "revoke")
    await rows(pool, "DELETE FROM api_grants WHERE member_id=?", [id]);
  else check(b.action === "status", "未知操作");
  return accessStatus(pool, id);
}

/** 独立只读入口，仅从认证头解析凭据，忽略外部指定的会员编号。 */
export async function readMember(pool, req) {
  const key = /^Bearer ([a-f0-9]{64})$/.exec(
    req.get("authorization") || "",
  )?.[1];
  check(key, "请提供有效访问凭据", 401);
  const [m] = await rows(
    pool,
    `SELECT m.id,m.login FROM api_grants g JOIN members m ON m.id=g.member_id
 WHERE g.enabled=1 AND g.token_digest=? AND g.expires_at>UTC_TIMESTAMP() AND m.state='active'`,
    [digest(key)],
  );
  check(m, "凭据已失效", 401);
  const op = req.params.operation;
  check(op === "profile" || op === "orders", "未知接口", 404);
  let result = { login: m.login };
  if (op === "orders") {
    const page = Number(req.query.page ?? 1),
      size = Number(req.query.size ?? 20);
    check(
      Number.isInteger(page) &&
        page >= 1 &&
        page <= 1000000 &&
        Number.isInteger(size) &&
        size >= 1 &&
        size <= 100,
      "分页参数错误",
    );
    const items = await rows(
      pool,
      `SELECT o.id,g.title game,b.period,CONCAT_WS(' · ',o.play,NULLIF(o.option_key,'')) content,o.amount*100 cents,o.prize*100 prize_cents,o.state,b.created_at FROM orders o JOIN order_batches b ON b.id=o.batch_id JOIN games g ON g.game=o.game WHERE b.member_id=? ORDER BY o.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      [m.id],
    );
    result = { items, page, size };
  }
  await rows(
    pool,
    "INSERT INTO member_api_calls(member_id,operation,called_at) VALUES(?,?,UTC_TIMESTAMP(3))",
    [m.id, op],
  );
  return result;
}
