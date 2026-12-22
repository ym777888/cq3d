import { betRange } from "./parameters.js";
import { pcSource } from "./pc28-feed.js";
import { check, rows, transaction } from "./core.js";

/** 两种下单方式使用同一玩法目录。名称是输入语言，入账以现有玩法表联合主键为准。 */
const basic = [
  "极大",
  "极小",
  "红波",
  "绿波",
  "蓝波",
  "大单",
  "大双",
  "豹子",
  "顺子",
  "对子",
  "小单",
  "小双",
  "庄",
  "庄对",
  "和",
  "闲对",
  "闲",
  "大",
  "小",
  "单",
  "双",
];
const catalog = [
  ...Array.from({ length: 28 }, (_, i) => ({
    label: "和值" + i,
    play: "和值",
    choice: String(i),
  })),
  ...basic.map((label) => ({ label, play: "主势盘", choice: label })),
  ...["百", "十", "个"].flatMap((prefix, i) =>
    [..."0123456789大小单双"].map((n) => ({
      label: prefix + n,
      play: "定位",
      choice: "第" + (i + 1) + "球 " + n,
    })),
  ),
];
const byLabel = new Map(catalog.map((v) => [v.label, v]));

/** 遇到目录以外的历史玩法应留待核对，不能直接判负。 */
export function knownPcChoice(play, choice) {
  return catalog.some((v) => v.play === play && v.choice === choice);
}

/** 不填充默认赔率。管理员可看到尚未配置的选项，会员仅获取已启用的价格和限额。 */
export async function pcBook(pool, admin = false) {
  const range = admin ? null : await betRange(pool);
  const rates = await rows(
    pool,
    "SELECT play,option_key choice,odds,min_amount minimum,max_amount maximum,enabled FROM play_rules WHERE game='pc28'",
  );
  return catalog.flatMap((option) => {
    const rate = rates.find(
      (r) => r.play === option.play && r.choice === option.choice,
    );
    if (!admin && !rate?.enabled) return [];
    if (range) {
      const [minimum, maximum] = range(rate.minimum, rate.maximum);
      if (+minimum > +maximum) return [];
      return [{ ...option, ...rate, minimum, maximum, enabled: true }];
    }
    return [{ ...option, ...rate, enabled: !!rate?.enabled }];
  });
}

/** 校验精度并保存规则与审计。初次配置必须由管理员显式启用。 */
export async function setPcRule(pool, operator, b) {
  const item = byLabel.get(b.label);
  check(item && typeof b.enabled === "boolean", "玩法无效");
  check(
    typeof b.odds === "number" &&
      /^\d{1,8}(\.\d{1,4})?$/.test(String(b.odds)) &&
      b.odds > 0,
    "请填写有效赔率，最多四位小数",
  );
  check(
    [b.minimum, b.maximum].every(
      (v) =>
        typeof v === "number" &&
        v >= 1 &&
        v <= 100000 &&
        /^\d+(\.\d{1,2})?$/.test(String(v)),
    ) && b.minimum <= b.maximum,
    "单注限额无效",
  );
  return transaction(pool, async (c) => {
    const values = [b.odds, b.minimum, b.maximum, b.enabled];
    await rows(
      c,
      "INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES('pc28',?,?,?,?,?,?) ON DUPLICATE KEY UPDATE odds=?,min_amount=?,max_amount=?,enabled=?",
      [item.play, item.choice, ...values, ...values],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,reason,changes) VALUES(?,'玩法配置',?,'调整加拿大PC28玩法',?)",
      [
        operator,
        "pc28/" + item.label,
        JSON.stringify({
          odds: b.odds,
          min: b.minimum,
          max: b.maximum,
          enabled: b.enabled,
        }),
      ],
    );
    return { ok: true };
  });
}

/** 正式 PC28 订单。按会员串行受理，重复请求在封盘后也能安全查询原回执。 */
export async function submitPcOrder(pool, user, b, live, now) {
  check(
    b.game === "pc28" && ["chat", "selection"].includes(b.source),
    "当前操作未开放",
    403,
  );
  check(user.login === b.account, "登录账号已改变，请刷新页面", 409);
  check(
    typeof b.period === "string" && /^\d{6,12}$/.test(b.period),
    "请等待正式期次",
  );
  check(
    typeof b.requestKey === "string" && /^[a-f0-9-]{32,36}$/.test(b.requestKey),
    "请求编号无效",
  );
  check(
    Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 100,
    "每单限 1 至 100 注",
  );
  const items = b.items.map((v) => {
    const option = byLabel.get(v?.label);
    check(
      option &&
        Number.isSafeInteger(v.cents) &&
        v.cents >= 100 &&
        v.cents <= 10000000 &&
        typeof v.odds === "string",
      "玩法或金额无效",
    );
    return { ...option, cents: v.cents, odds: v.odds };
  });
  const total = items.reduce((sum, v) => sum + v.cents, 0),
    amount = (total / 100).toFixed(2);
  const receipt = await transaction(pool, async (c) => {
    const [m] = await rows(
      c,
      "SELECT state,rebate_percent FROM members WHERE id=? FOR UPDATE",
      [user.id],
    );
    check(m?.state === "active", "账号不可用", 403);
    const [w] = await rows(
      c,
      "SELECT balance FROM wallets WHERE member_id=? FOR UPDATE",
      [user.id],
    );
    const [prior] = await rows(
      c,
      "SELECT id,game,period,source FROM order_batches WHERE member_id=? AND request_key=?",
      [user.id, b.requestKey],
    );
    if (prior) {
      const lines = await rows(
        c,
        "SELECT play,option_key,amount,odds_snapshot FROM orders WHERE batch_id=? ORDER BY id",
        [prior.id],
      );
      check(
        prior.game === b.game &&
          prior.period === b.period &&
          prior.source === b.source &&
          lines.length === items.length &&
          lines.every(
            (o, i) =>
              o.play === items[i].play &&
              o.option_key === items[i].choice &&
              Math.round(Number(o.amount) * 100) === items[i].cents &&
              o.odds_snapshot === items[i].odds,
          ),
        "请求编号已用于其他注单",
        409,
      );
      return { batch: String(prior.id), balance: Number(w.balance), total };
    }
    const [g] = await rows(
      c,
      "SELECT enabled,latest_draw_api,close_seconds FROM games WHERE game='pc28' LOCK IN SHARE MODE",
    );
    check(g.enabled, "彩种已停用", 409);
    const [p] = await rows(
      c,
      "SELECT state,opens_at,closes_at,draw_at,site_generated FROM periods WHERE game='pc28' AND period=? LOCK IN SHARE MODE",
      [b.period],
    );
    check(
      p && !p.site_generated && p.state === "open",
      "本期未开盘或已封盘",
      409,
    );
    const rates = await rows(
      c,
      "SELECT play,option_key,odds,min_amount,max_amount,enabled FROM play_rules WHERE game='pc28' LOCK IN SHARE MODE",
    );
    const range = await betRange(c, true);
    for (const item of items) {
      const r = rates.find(
        (v) => v.play === item.play && v.option_key === item.choice,
      );
      check(r?.enabled, item.label + "未开放", 409);
      check(item.odds === r.odds, item.label + "赔率已调整，请重新确认", 409);
      const [minimum, maximum] = range(r.min_amount, r.max_amount);
      check(+minimum <= +maximum, item.label + "暂未开放", 409);
      check(
        item.cents >= Math.round(Number(minimum) * 100) &&
          item.cents <= Math.round(Number(maximum) * 100),
        item.label + "单注限额 " + minimum + " 至 " + maximum,
      );
    }
    check(w, "可用余额不足");
    // 等待所有锁后重新核对时钟，不能凭客户端的倒计时或先前快照扣款。
    const current = await live.cycles.forOrder(c, "pc28"),
      at = now();
    check(
      current?.feed &&
        pcSource(g.latest_draw_api) &&
        current.state === "open" &&
        current.period === b.period &&
        at >= +p.opens_at &&
        at <
          Math.min(
            +p.closes_at,
            +p.draw_at - g.close_seconds * 1000,
            current.closes,
          ),
      "期次已切换或已封盘",
      409,
    );
    const debit = await rows(
      c,
      "UPDATE wallets SET balance=balance-CAST(? AS DECIMAL(18,2)),revision=revision+1 WHERE member_id=? AND balance>=CAST(? AS DECIMAL(18,2))",
      [amount, user.id, amount],
    );
    check(debit.affectedRows === 1, "可用余额不足");
    const [wallet] = await rows(
      c,
      "SELECT balance FROM wallets WHERE member_id=?",
      [user.id],
    );
    const batch = await rows(
      c,
      "INSERT INTO order_batches(member_id,request_key,game,period,source,created_at) VALUES(?,?,'pc28',?,?,?)",
      [user.id, b.requestKey, b.period, b.source, new Date(at)],
    );
    const id = String(batch.insertId);
    await rows(
      c,
      `INSERT INTO orders(batch_id,game,play,option_key,selection,odds_snapshot,rebate_snapshot,amount,state) VALUES ${items.map(() => "(?, 'pc28',?,?,JSON_ARRAY(?),?,?,?,'pending')").join(",")}`,
      items.flatMap((v) => [
        id,
        v.play,
        v.choice,
        v.label,
        v.odds,
        m.rebate_percent,
        (v.cents / 100).toFixed(2),
      ]),
    );
    await rows(
      c,
      "INSERT INTO ledger_entries(member_id,event_key,batch_id,kind,delta,balance_after,created_at) VALUES(?,?,?,'debit',?,?,?)",
      [user.id, "debit:" + id, id, "-" + amount, wallet.balance, new Date(at)],
    );
    return { batch: id, balance: Number(wallet.balance), total };
  });
  live.refreshGame("pc28");
  return receipt;
}
