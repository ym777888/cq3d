import {
  rechargeRules,
  validateRules,
  checkRechargeAmount,
} from "./recharge-rules.js";
import { paymentEvent } from "./payment-log.js";
import { paymentOrigin } from "./parameters.js";
import { check, rows, transaction } from "./core.js";
import {
  createCheckout,
  validateSettings,
  verifyNotification,
} from "./wutong.js";

/** 多条梧桐通道共享协议，独立编号用于查找配置和校验会员重试。 */
export function isWutong(code) {
  return typeof code === "string" && /^wutong(?:_[a-f0-9]{16})?$/.test(code);
}

/** 会员只读启用项的编号、名称、图标和充值规则。仅管理员打开指定配置时返回明文 API Key。 */
export async function channels(pool, admin = false, code) {
  if (!admin) {
    const site = await paymentOrigin(pool);
    const enabled = await rows(
      pool,
      "SELECT code,name,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(settings,'$.icon')),'') AS icon,JSON_EXTRACT(settings,'$.rules') AS rules FROM payment_channels WHERE enabled=1 AND (code='offline' OR ?=1) ORDER BY code='wutong' DESC,code DESC",
      [site ? 1 : 0],
    );
    return enabled.map((row) => ({ ...row, rules: rechargeRules(row.rules) }));
  }
  const list = await rows(
    pool,
    "SELECT * FROM payment_channels ORDER BY code='wutong' DESC,code DESC",
  );
  const items = list.map(({ settings, enabled, ...row }) => {
    const { apiKey, secret: legacySecret, ...fields } = settings || {};
    return {
      ...row,
      adminName: row.code === "offline" ? "线下人工审核" : "通道 1 · 梧桐支付",
      icon: "",
      ...fields,
      rules: rechargeRules(settings?.rules),
      enabled: !!enabled,
      configured: !!apiKey,
      ...(row.code === code ? { secret: apiKey ?? "" } : {}),
    };
  });
  if (code === undefined) return items;
  const item = items.find((row) => row.code === code);
  check(item, "通道不存在", 404);
  return item;
}

/** 旧试验版的 secret 是密文，不能将其作为商户原始密钥签名。 */
function merchantKey(settings) {
  check(settings?.apiKey, "请重新配置通道 API Key", 409);
  return settings.apiKey;
}

/** 配置和开关共用修订号，避免旧窗口覆盖新密钥。审计不记录接入参数。 */
export async function saveChannel(pool, operator, input) {
  const { code, revision, enabled, secret = "" } = input;
  check(
    (code === "offline" || isWutong(code)) && typeof enabled === "boolean",
    "通道无效",
  );
  return transaction(pool, async (c) => {
    // 新表单在首次打开时分配编号，保存才创建；重试同一编号不能覆盖已保存的通道。
    const creating = revision === 0;
    if (creating) {
      check(
        isWutong(code) &&
          code !== "wutong" &&
          typeof input.adminName === "string" &&
          typeof input.name === "string",
        "新通道信息不完整",
      );
      await rows(
        c,
        "INSERT INTO payment_channels(code,name,revision) VALUES(?,'',0)",
        [code],
      );
    }
    const [row] = await rows(
      c,
      "SELECT * FROM payment_channels WHERE code=? FOR UPDATE",
      [code],
    );
    check(row?.revision === revision, "配置已变化，请刷新", 409);
    let settings = row.settings;
    if (input.name !== undefined) {
      check(
        typeof input.name === "string" &&
          input.name.trim() &&
          input.name.length <= 40,
        "请输入客户端名称，最多 40 字",
      );
      row.name = input.name.trim();
      // 图标只用于展示，不参与网关签名或决定支付渠道编码。
      const icon =
        input.icon === undefined ? (settings?.icon ?? "") : input.icon;
      check(["", "wechat", "alipay"].includes(icon), "请选择有效的通道图标");
      // 未接入的停用通道也可以先改名，不允许用空表单覆盖已有商户配置。
      const needsSettings =
        settings?.apiKey ||
        settings?.secret ||
        enabled ||
        input.gateway ||
        input.merchant ||
        input.bank ||
        secret;
      if (isWutong(code) && needsSettings) {
        const { gateway, merchant, bank, product } = input;
        check(
          typeof secret === "string" && secret.length <= 512 && secret.trim(),
          "API Key 无效",
        );
        settings = {
          icon,
          gateway,
          merchant,
          bank,
          product,
          apiKey: secret,
        };
        validateSettings(settings);
      } else settings = { icon };
    }
    // 开关和旧版客户端未提交规则时保留原配置。
    if (input.rules !== undefined || row.settings?.rules) {
      settings = {
        ...settings,
        rules:
          input.rules === undefined
            ? row.settings.rules
            : validateRules(input.rules),
      };
    }
    // 后台名称只用于运营识别，旧客户端未提交该字段时保留原值。
    const adminName =
      input.adminName === undefined ? row.settings?.adminName : input.adminName;
    if (adminName !== undefined) {
      check(
        typeof adminName === "string" &&
          adminName.trim() &&
          adminName.trim().length <= 40,
        "请输入支付通道名称，最多 40 字",
      );
      settings = { ...settings, adminName: adminName.trim() };
    }
    if (enabled && isWutong(code)) {
      merchantKey(settings);
      validateSettings(settings);
    }
    await rows(
      c,
      "UPDATE payment_channels SET enabled=?,name=?,settings=?,revision=revision+1 WHERE code=?",
      [enabled, row.name, settings && JSON.stringify(settings), code],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,?,?,?)",
      [
        operator,
        "支付通道配置",
        "payment:" + code,
        JSON.stringify({
          creating,
          enabled,
          revision: revision + 1,
          icon: settings?.icon ?? "",
          adminName: settings?.adminName,
          rules: settings?.rules,
          keyChanged: settings?.apiKey !== row.settings?.apiKey,
        }),
      ],
    );
    return { ok: true };
  });
}

/** 申请创建时锁定通道，保存接入快照，停用或换密后仍可验证旧单。 */
export async function paymentSnapshot(c, code, amount) {
  const [row] = await rows(
    c,
    "SELECT * FROM payment_channels WHERE code=? AND enabled=1 LOCK IN SHARE MODE",
    [code],
  );
  check(row, "充值通道已关闭，请刷新", 409);
  checkRechargeAmount(row.settings?.rules, amount);
  if (code === "offline") return null;
  const site = await paymentOrigin(c, true);
  check(site, "请先在参数配置中设置支付回调域名", 409);
  merchantKey(row.settings);
  validateSettings(row.settings);
  return {
    ...row.settings,
    site,
    channel: code,
    name: row.name,
    date: new Date(Date.now() + 28800000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " "),
  };
}

/** 仅向通道提交刚创建的订单。通知可能先于响应到达，此时不再跳转到支付页。 */
export async function finishCheckout(pool, { id, dispatch }) {
  const { order, amount, snapshot } = dispatch;
  let paymentUrl, failure;
  try {
    paymentUrl = await createCheckout(
      order,
      amount,
      snapshot,
      merchantKey(snapshot),
    );
  } catch (error) {
    // 失败或超时的订单仍可接收迟到通知，但不会再次提交同一个订单号。
    failure = error;
  }
  const result = await rows(
    pool,
    "UPDATE fund_requests SET payment_snapshot=JSON_REMOVE(payment_snapshot,'$.sendingAt') WHERE id=? AND state='pending'",
    [id],
  );
  if (!result.affectedRows) {
    paymentEvent("订单状态已变化", { id });
    return { id };
  }
  if (failure) throw failure;
  return { id, paymentUrl };
}

/** 使用原单密钥验证异步到账。 */
export function verifyPayment(body, request) {
  return verifyNotification(
    body,
    request,
    merchantKey(request.payment_snapshot),
  );
}
