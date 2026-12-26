import { check } from "./core.js";

/** 旧通道沿用原来的快捷金额和手输模式。会员接口只返回约定的展示字段。 */
export function rechargeRules(rules) {
  return {
    min: rules?.min ?? "",
    max: rules?.max ?? "",
    tiers: rules?.tiers ?? "50,100,200,500,1000,2000",
    allowCustom: rules?.allowCustom ?? true,
  };
}

const whole = (v) => typeof v === "string" && /^[1-9]\d{0,12}$/.test(v);

/** 后台按整元配置。空限额表示不额外限制，档位按录入顺序展示。 */
export function validateRules(input) {
  check(
    input && typeof input.allowCustom === "boolean",
    "请设置是否允许自定义金额",
  );
  const { min, max, tiers, allowCustom } = input;
  check(
    (min === "" || whole(min)) && (max === "" || whole(max)),
    "最小金额和最大金额请填写最多 13 位的正整数，或留空",
  );
  check(!min || !max || Number(min) <= Number(max), "最小金额不能大于最大金额");
  check(typeof tiers === "string", "请填写充值档位");
  const values = tiers.trim() ? tiers.split(",").map((v) => v.trim()) : [];
  check(
    allowCustom || values.length,
    "关闭自定义金额时，请至少填写一个充值档位",
  );
  check(
    values.every(whole),
    "充值档位须为正整数，请用英文逗号分隔，如 100,500,1000",
  );
  check(new Set(values).size === values.length, "充值档位不能重复");
  check(
    values.every(
      (v) =>
        (!min || Number(v) >= Number(min)) &&
        (!max || Number(v) <= Number(max)),
    ),
    "充值档位必须在最小金额和最大金额范围内",
  );
  return { min, max, tiers: values.join(","), allowCustom };
}

/** 在新建申请的事务中按最新规则复核。兼容旧接口的两位小数，按分精确比较。 */
export function checkRechargeAmount(rules, amount) {
  const { min, max, tiers, allowCustom } = rechargeRules(rules);
  const cents = Number(amount.replace(".", ""));
  check(
    !min || cents >= Number(min) * 100,
    `该通道最低充值金额为 ${min} 元，请修改金额`,
  );
  check(
    !max || cents <= Number(max) * 100,
    `该通道最高充值金额为 ${max} 元，请修改金额`,
  );
  check(
    allowCustom || tiers.split(",").some((v) => Number(v) * 100 === cents),
    "该通道仅支持指定充值档位，请重新选择金额",
  );
}
