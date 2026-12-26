import { check, rows, transaction } from "./core.js";
import { richText } from "./rich-text.js";

/** 省略字段保留旧值，显式空文档清除规则说明。 */
export function ruleDescription(value) {
  return value === undefined ? null : richText(value, "规则说明", 5000).trim();
}

/** 单独更新说明并写审计，不改变采集版本、期次或受理参数。 */
export async function saveGameRules(
  pool,
  operator,
  { game, calculationRules, bettingRules },
) {
  const values = [calculationRules, bettingRules].map(ruleDescription);
  check(
    typeof game === "string" && game && values.some((v) => v !== null),
    "请选择彩种并填写规则",
  );
  return transaction(pool, async (c) => {
    const result = await rows(
      c,
      "UPDATE games SET calculation_rules=COALESCE(?,calculation_rules),betting_rules=COALESCE(?,betting_rules) WHERE game=?",
      [...values, game],
    );
    check(result.affectedRows, "彩种不存在");
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref) VALUES(?,'编辑彩种规则',?)",
      [operator, "games/" + game],
    );
    return { ok: true };
  });
}
