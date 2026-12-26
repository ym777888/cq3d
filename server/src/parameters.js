import { parsePaymentAddress } from "./payment-address.js";
import { check, rows, transaction } from "./core.js";

const platformKeys = ["platform.name", "platform.line", "platform.serviceUrl"];
const withdrawalKeys = ["withdraw.min", "withdraw.max", "withdraw.daily"];
const betKeys = ["bet.min", "bet.max", "bet.round"];
const amountKeys = [...betKeys, ...withdrawalKeys];
const callbackKey = "payment.callbackUrl";
const builtins = new Set([...platformKeys, ...amountKeys, callbackKey]);

/** 只用全局参数确定新订单的回调根地址，留空时可继续使用线下充值。 */
export async function paymentOrigin(c, lock = false) {
  const value = (
    await read(c, [callbackKey], lock ? "LOCK IN SHARE MODE" : "")
  )[callbackKey];
  return value ? parsePaymentAddress(value, "支付回调域名").origin : "";
}
const fields =
  "param_key AS `key`,param_name name,group_tag tag,remark,revision,DATE_FORMAT(updated_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') updated";

/** 列表仅读取短预览，编辑时按键读取完整正文。 */
export async function parameters(pool, key) {
  if (key !== undefined) {
    check(typeof key === "string", "参数键无效");
    const [item] = await rows(
      pool,
      "SELECT " +
        fields +
        ",param_value AS value FROM global_parameters WHERE param_key=?",
      [key],
    );
    check(item, "参数不存在", 404);
    return item;
  }
  return rows(
    pool,
    "SELECT " +
      fields +
      ",LEFT(param_value,80) preview,CHAR_LENGTH(param_value) size FROM global_parameters ORDER BY group_tag,param_key",
  );
}

/** 业务端显式指定键，避免将自定义大文本带入会员快照或高频下单查询。 */
async function read(c, keys, lock = "") {
  const data = await rows(
    c,
    "SELECT param_key,param_value FROM global_parameters WHERE param_key IN (" +
      keys.map(() => "?").join(",") +
      ") ORDER BY param_key " +
      lock,
    keys,
  );
  check(data.length === keys.length, "缺少系统参数", 503);
  return Object.fromEntries(data.map((r) => [r.param_key, r.param_value]));
}

/** 仅公开会员界面使用的三项展示配置。 */
export async function branding(pool) {
  const p = await read(pool, platformKeys);
  return {
    name: p["platform.name"],
    line: p["platform.line"],
    serviceUrl: p["platform.serviceUrl"],
  };
}

/** 金额统一按分比较，避免小数舍入和大额累计精度损失。 */
function cents(value) {
  const [n, d = ""] = value.split(".");
  return BigInt(n) * 100n + BigInt(d.padEnd(2, "0"));
}

/** 会员与全局限注共用定点金额格式，避免 MySQL 对额外小数位自动舍入。 */
export function validateAmount(value) {
  check(
    typeof value === "string" &&
      /^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(value) &&
      cents(value) > 0n,
    "请输入正数金额，最多两位小数",
  );
}

/** 仅允许正金额，每轮限注和提现日限额的空值表示未启用。锁住成对参数，避免并发修改引入倒置区间。 */
async function validate(c, key, value) {
  if (amountKeys.includes(key)) {
    if (["withdraw.daily", "bet.round"].includes(key) && !value) return;
    validateAmount(value);
    const p = await read(c, amountKeys, "FOR UPDATE");
    p[key] = value;
    check(
      cents(p["bet.min"]) >= 100n && cents(p["bet.max"]) <= 10000000n,
      "单注金额范围为 1 至 100000",
    );
    for (const type of ["bet", "withdraw"])
      check(
        cents(p[type + ".min"]) <= cents(p[type + ".max"]),
        "最小额不能大于最大额",
      );
    check(
      !p["withdraw.daily"] ||
        cents(p["withdraw.daily"]) >= cents(p["withdraw.min"]),
      "每日提现限额不能低于提现最小额",
    );
  } else if (key === "platform.serviceUrl" && value) {
    check(
      value.length <= 2048 &&
        /^https?:\/\//i.test(value) &&
        URL.canParse(value) &&
        !/\s/.test(value) &&
        !new URL(value).username &&
        !new URL(value).password,
      "请填写有效的 HTTP 或 HTTPS 客服链接",
    );
  } else if (key === "platform.name" || key === "platform.line") {
    check(
      value.length > 0 && value.length <= 40 && !/[\r\n]/.test(value),
      "请输入 1 至 40 字的名称",
    );
  }
}

/** 参数键创建后固定。按版本防止覆盖他人的修改，审计不复制正文。 */
export async function saveParameter(
  pool,
  operator,
  { key, name, value, tag, remark = "", revision },
) {
  check(
    typeof key === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(key),
    "参数键须以字母开头，可含数字、点、横线和下划线",
  );
  check(
    typeof name === "string" && name.trim() && name.length <= 64,
    "请填写参数名称，最多 64 字",
  );
  check(
    typeof tag === "string" && tag.trim() && tag.length <= 40,
    "请填写分组标签，最多 40 字",
  );
  check(typeof remark === "string" && remark.length <= 500, "备注最多 500 字");
  check(
    typeof value === "string" && Buffer.byteLength(value) <= 4194304,
    "参数值最大 4 MiB",
  );
  check(Number.isSafeInteger(revision) && revision >= 0, "参数版本无效");
  if (builtins.has(key)) value = value.trim();
  if (key === callbackKey && value)
    value = parsePaymentAddress(value, "支付回调域名").origin;
  return transaction(pool, async (c) => {
    await validate(c, key, value);
    const args = [name.trim(), value, tag.trim(), remark.trim(), key];
    if (revision === 0) {
      try {
        await rows(
          c,
          "INSERT INTO global_parameters(param_name,param_value,group_tag,remark,param_key,updated_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3))",
          args,
        );
      } catch (e) {
        if (e.code === "ER_DUP_ENTRY") check(false, "参数键已存在", 409);
        throw e;
      }
    } else {
      const result = await rows(
        c,
        "UPDATE global_parameters SET param_name=?,param_value=?,group_tag=?,remark=?,revision=revision+1,updated_at=UTC_TIMESTAMP(3) WHERE param_key=? AND revision=?",
        [...args, revision],
      );
      check(result.affectedRows === 1, "参数已变更，请刷新后重试", 409);
    }
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,?,?,?)",
      [
        operator,
        revision ? "修改参数" : "新增参数",
        key,
        JSON.stringify({ revision: revision + 1 }),
      ],
    );
    return { revision: revision + 1 };
  });
}

/** 单注取全局与玩法限额的交集，受理时同时锁住每轮限注。 */
export async function betLimits(c, lock = false) {
  const p = await read(c, betKeys, lock ? "LOCK IN SHARE MODE" : "");
  return {
    range: (min, max) => [
      Math.max(+min, +p["bet.min"]).toFixed(2),
      Math.min(+max, +p["bet.max"]).toFixed(2),
    ],
    round: p["bet.round"],
  };
}

/** 选号报价和扣款校验共用同一累计口径。未限制时省略订单查询。 */
export async function roundBudget(c, memberId, game, period, limit) {
  if (!limit) return null;
  const [row] = await rows(
    c,
    `SELECT COALESCE(SUM(o.amount),0) AS used_amount
    FROM order_batches b JOIN orders o ON o.batch_id=b.id
    WHERE b.member_id=? AND b.game=? AND b.period=? AND o.state<>'cancelled'`,
    [memberId, game, period],
  );
  const used = String(row.used_amount);
  const remaining = cents(limit) - cents(used);
  return { used, remainingCents: Number(remaining > 0n ? remaining : 0n) };
}

/** 必须在会员行锁内、重复请求返回之后调用。跨入口合计有效子单，避免分单绕过限额。 */
export async function checkRoundLimit(
  c,
  memberId,
  game,
  period,
  totalCents,
  limit,
) {
  const budget = await roundBudget(c, memberId, game, period, limit);
  if (!budget) return;
  check(
    totalCents <= budget.remainingCents,
    "已达到每轮最大限注 " +
      limit +
      " 元，本期已下注 " +
      budget.used +
      " 元，本次 " +
      (totalCents / 100).toFixed(2) +
      " 元，请减少下注金额",
  );
}

/** 在会员行锁内按申请日合计。created_at 使用 MySQL 会话本地时间，按当前时差折回北京时间零点。 */
export async function checkWithdrawal(c, id, value) {
  const p = await read(c, withdrawalKeys, "LOCK IN SHARE MODE");
  check(
    cents(value) >= cents(p["withdraw.min"]) &&
      cents(value) <= cents(p["withdraw.max"]),
    "单次提现范围为 " + p["withdraw.min"] + " 至 " + p["withdraw.max"],
  );
  if (!p["withdraw.daily"]) return;
  const [row] = await rows(
    c,
    `SELECT COALESCE(SUM(amount),0) used_amount FROM fund_requests
  WHERE member_id=? AND kind='withdraw' AND state IN ('pending','approved')
  AND created_at>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)-INTERVAL 8 HOUR+INTERVAL TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),NOW()) SECOND
  AND created_at<=NOW(3)`,
    [id],
  );
  check(
    cents(String(row.used_amount)) + cents(value) <= cents(p["withdraw.daily"]),
    "超出每日提现限额 " + p["withdraw.daily"],
  );
}
