import { betLimits, checkRoundLimit, roundBudget } from "./parameters.js";
import { ids } from "./byw.js";
import { sourceUrl, drawGame } from "./draw-source.js";
import { playsFor, gameKey } from "./play-registry.js";
import { check, rows, transaction } from "./core.js";

/** 旧版报价请求未带彩种时由调用处指定 PC28，未知编码不能回落。 */
function catalogFor(game) {
  check(playsFor(game), "彩种无效");
  return playsFor(game).catalog;
}

/** 遇到目录以外的历史玩法应留待核对，不能直接判负。 */
export function knownPcChoice(play, choice, game = "pc28") {
  return catalogFor(game).some((v) => v.play === play && v.choice === choice);
}

/** 不填充默认赔率。管理员可看到尚未配置的选项，会员可提交报价仅包含已启用且限额有效的项。 */
export async function pcBook(pool, admin = false, game = "pc28", request) {
  const options = catalogFor(game);
  const limits = admin ? null : await betLimits(pool);
  const range = limits?.range;
  const rates = await rows(
    pool,
    "SELECT play,option_key choice,odds,min_amount minimum,max_amount maximum,enabled FROM play_rules WHERE game=?",
    [game],
  );
  const byOption = new Map(rates.map((r) => [r.play + "/" + r.choice, r]));
  const lookup = (option) => byOption.get(option.play + "/" + option.choice);
  const book = options.flatMap((option) => {
    const rate = lookup(option);
    if (!admin && !rate?.enabled) return [];
    if (range) {
      const [minimum, maximum] = range(rate.minimum, rate.maximum);
      if (+minimum > +maximum) return [];
      return [{ ...option, ...rate, minimum, maximum, enabled: true }];
    }
    return [{ ...option, ...rate, enabled: !!rate?.enabled }];
  });
  // 老客户端和管理端继续获取数组。聊天弹窗只读取登录会员的余额与指定期次可用额度。
  if (!request || !limits) return book;
  const { memberId, period } = request;
  const [wallet] = await rows(
    pool,
    "SELECT w.balance,m.round_limit FROM members m LEFT JOIN wallets w ON w.member_id=m.id WHERE m.id=?",
    [memberId],
  );
  const budget = period
    ? await roundBudget(
        pool,
        memberId,
        game,
        period,
        wallet?.round_limit ?? limits.round,
      )
    : null;
  return {
    rates: book,
    // 目录展示价只供查看，不能作为可受理的报价或绕过限额校验。
    ...(gameKey(game) === "cqssc"
      ? {
          catalog: options.map((option) => ({
            ...option,
            displayOdds: lookup(option)?.odds,
          })),
        }
      : {}),
    balance: Number(wallet?.balance ?? 0),
    remainingCents: budget?.remainingCents ?? null,
  };
}

/** 单项和批量编辑都只接受 1 至 100000 元，最多两位小数。 */
function validLimit(v) {
  return (
    typeof v === "number" &&
    v >= 1 &&
    v <= 100000 &&
    /^\d+(\.\d{1,2})?$/.test(String(v))
  );
}

/** 只切换已定价玩法。锁定目标后重新核对管理员确认的变更数量，避免扩大操作范围。 */
export async function setRuleStatus(
  pool,
  operator,
  { game, enabled, expectedCount },
) {
  if (game !== "all") catalogFor(game);
  check(
    typeof enabled === "boolean" &&
      Number.isSafeInteger(expectedCount) &&
      expectedCount > 0,
    "请选择要变更的玩法和状态",
  );
  const scope = " WHERE enabled=?" + (game === "all" ? "" : " AND game=?");
  const args = game === "all" ? [!enabled] : [!enabled, game];
  return transaction(pool, async (c) => {
    const targets = await rows(
      c,
      "SELECT game,play,option_key FROM play_rules" + scope + " FOR UPDATE",
      args,
    );
    check(
      targets.length === expectedCount,
      "玩法状态已变化，请刷新后重新确认",
      409,
    );
    if (enabled)
      check(
        targets.every((r) => knownPcChoice(r.play, r.option_key, r.game)),
        "包含未接入的玩法，请先核对配置",
      );
    const result = await rows(c, "UPDATE play_rules SET enabled=?" + scope, [
      enabled,
      ...args,
    ]);
    check(
      result.affectedRows === expectedCount,
      "玩法状态已变化，请刷新后重新确认",
      409,
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,?,?,?)",
      [
        operator,
        enabled ? "批量开启玩法" : "批量关闭玩法",
        game,
        JSON.stringify({ enabled, count: targets.length }),
      ],
    );
    return { count: targets.length };
  });
}

/** 按明确范围锁定所有已配置玩法，单边修改有冲突时整批回滚，不影响赔率和启停。 */
export async function setRuleLimits(
  pool,
  operator,
  { game, minimum, maximum },
) {
  const all = game === "all";
  if (!all) catalogFor(game);
  check(minimum != null || maximum != null, "请至少填写一个限额");
  check(
    [minimum, maximum].every((v) => v == null || validLimit(v)),
    "单注限额应为 1 至 100000 元，最多两位小数",
  );
  const scope = all ? "" : " WHERE game=?";
  const args = all ? [] : [game];
  return transaction(pool, async (c) => {
    const rules = await rows(
      c,
      "SELECT min_amount,max_amount FROM play_rules" + scope + " FOR UPDATE",
      args,
    );
    check(rules.length, "所选范围没有已配置的玩法");
    check(
      rules.every(
        (r) =>
          (minimum ?? Number(r.min_amount)) <=
          (maximum ?? Number(r.max_amount)),
      ),
      "部分玩法的单注下限会超过上限，请调整金额或同时填写上下限",
    );
    await rows(
      c,
      "UPDATE play_rules SET min_amount=COALESCE(?,min_amount),max_amount=COALESCE(?,max_amount)" +
        scope,
      [minimum ?? null, maximum ?? null, ...args],
    );
    const count = rules.length;
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,'批量修改单注限额',?,?)",
      [operator, game, JSON.stringify({ minimum, maximum, count })],
    );
    return { count };
  });
}

/** 校验精度并保存规则与审计。初次配置必须由管理员显式启用。 */
export async function setPcRule(pool, operator, b) {
  const game = b.game === undefined ? "pc28" : b.game;
  const item = catalogFor(game).find((v) => v.label === b.label);
  check(item && typeof b.enabled === "boolean", "玩法无效");
  check(
    typeof b.odds === "number" &&
      /^\d{1,8}(\.\d{1,4})?$/.test(String(b.odds)) &&
      b.odds > 0,
    "请填写有效赔率，最多四位小数",
  );
  check(
    validLimit(b.minimum) && validLimit(b.maximum) && b.minimum <= b.maximum,
    "单注限额无效",
  );
  return transaction(pool, async (c) => {
    const values = [b.odds, b.minimum, b.maximum, b.enabled];
    await rows(
      c,
      "INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE odds=?,min_amount=?,max_amount=?,enabled=?",
      [game, item.play, item.choice, ...values, ...values],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,reason,changes) VALUES(?,'玩法配置',?,'调整彩种玩法',?)",
      [
        operator,
        game + "/" + item.label,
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

/** 正式房间订单。按会员串行受理，重复请求在封盘后也能安全查询原回执。 */
export async function submitPcOrder(pool, user, b, live, now) {
  check(
    (b.game === "pc28" && ["chat", "selection"].includes(b.source)) ||
      (playsFor(b.game) && b.source === "chat"),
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
  const byLabel = new Map(catalogFor(b.game).map((v) => [v.label, v]));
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
      "SELECT state,rebate_percent,round_limit FROM members WHERE id=? FOR UPDATE",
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
      "SELECT enabled,latest_draw_api,close_seconds FROM games WHERE game=? LOCK IN SHARE MODE",
      [b.game],
    );
    check(g?.enabled, "彩种已停用", 409);
    const [p] = await rows(
      c,
      "SELECT state,opens_at,closes_at,draw_at,site_generated FROM periods WHERE game=? AND period=? LOCK IN SHARE MODE",
      [drawGame(b.game), b.period],
    );
    check(
      p &&
        !p.site_generated &&
        (p.state === "open" || (b.game === "ca3d" && p.state === "scheduled")),
      "本期未开盘或已封盘",
      409,
    );
    const rates = await rows(
      c,
      "SELECT play,option_key,odds,min_amount,max_amount,enabled FROM play_rules WHERE game=? LOCK IN SHARE MODE",
      [b.game],
    );
    const { range, round } = await betLimits(c, true);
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
    await checkRoundLimit(
      c,
      user.id,
      b.game,
      b.period,
      total,
      m.round_limit ?? round,
    );
    // 加拿大 3D 复用正式期号，仅为订单外键保留本房间的排期，不复制开奖结果。
    if (b.game === "ca3d") {
      await rows(
        c,
        "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES('ca3d',?,?,?,?,'open') ON DUPLICATE KEY UPDATE period=period",
        [b.period, p.opens_at, p.closes_at, p.draw_at],
      );
      const [mirror] = await rows(
        c,
        "SELECT state,site_generated,draw_at FROM periods WHERE game='ca3d' AND period=? FOR UPDATE",
        [b.period],
      );
      check(
        !mirror.site_generated &&
          mirror.state === "open" &&
          +mirror.draw_at === +p.draw_at,
        "本期期次冲突",
        409,
      );
    }
    // 等待所有锁后重新核对时钟，不能凭客户端的倒计时或先前快照扣款。
    const current = await live.cycles.forOrder(c, b.game),
      at = now();
    check(
      current?.feed &&
        sourceUrl(
          {
            game: b.game,
            latest_draw_api: g.latest_draw_api,
            collection: { type: ids[gameKey(b.game)] },
          },
          "latest",
        ) &&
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
      "INSERT INTO order_batches(member_id,request_key,game,period,source,created_at) VALUES(?,?,?,?,?,?)",
      [user.id, b.requestKey, b.game, b.period, b.source, new Date(at)],
    );
    const id = String(batch.insertId);
    await rows(
      c,
      `INSERT INTO orders(batch_id,game,play,option_key,selection,odds_snapshot,rebate_snapshot,amount,state) VALUES ${items.map(() => "(?,?,?,?,JSON_ARRAY(?),?,?,?,'pending')").join(",")}`,
      items.flatMap((v) => [
        id,
        b.game,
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
  live.refreshGame(b.game);
  return receipt;
}
