import { parseFragment, serialize } from "parse5";
import { check, rows, transaction } from "./core.js";

const prefix = "<!--cq3d:rich-->";
const allowed = new Set([
  "span",
  "p",
  "br",
  "h3",
  "strong",
  "em",
  "u",
  "s",
  "ol",
  "ul",
  "li",
]);

/** 仅接收编辑器生成的文字颜色和字号，拒绝其他 CSS 声明与外部资源。 */
function validAttribute(tag, { name, value }) {
  if (tag === "ol") return name === "start" && /^-?\d{1,9}$/.test(value);
  if (tag !== "span" || name !== "style") return false;
  const declarations = value
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    declarations.length > 0 &&
    declarations.length <= 2 &&
    declarations.every((item) => {
      if (/^font-size:\s*(?:1[2-9]|2\d|3[0-6])px$/.test(item)) return true;
      if (/^color:\s*#[a-f\d]{6}$/i.test(item)) return true;
      const rgb = /^color:\s*rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/.exec(
        item,
      );
      return rgb && rgb.slice(1).every((n) => Number(n) <= 255);
    })
  );
}

/** 省略字段保留原值。只有显式标记的文档按 HTML 解析，旧说明仍按纯文本处理。 */
export function ruleDescription(value) {
  if (value === undefined) return null;
  check(typeof value === "string", "规则说明须为文本");
  const raw = value.trim();
  if (!raw.startsWith(prefix)) {
    check(value.length <= 5000, "规则说明须为不超过 5000 字的文本");
    return raw;
  }
  check(Buffer.byteLength(raw) <= 65535, "规则格式过多，请简化格式");
  const fragment = parseFragment(raw.slice(prefix.length));
  let text = "";
  // 禁止脚本、外部资源和事件属性，限制嵌套避免深层列表耗尽调用栈。
  function visit(node, depth) {
    if (node.nodeName === "#text") {
      text += node.value;
      return;
    }
    check(
      depth <= 32 &&
        allowed.has(node.tagName) &&
        node.attrs.every((attr) => validAttribute(node.tagName, attr)),
      "规则包含不支持的格式",
    );
    for (const child of node.childNodes) visit(child, depth + 1);
  }
  for (const child of fragment.childNodes) visit(child, 1);
  check(text.length <= 5000, "规则说明不能超过 5000 字");
  const result = prefix + serialize(fragment);
  check(Buffer.byteLength(result) <= 65535, "规则格式过多，请简化格式");
  return text.trim() ? result : "";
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
