import { parseFragment, serialize } from "parse5";
import { check } from "./core.js";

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

/** 仅接收段落及标题对齐、列表起始序号、文字颜色和字号，拒绝其他 CSS 声明与外部资源。 */
function validAttribute(tag, { name, value }) {
  if (tag === "p" || tag === "h3")
    return (
      name === "style" &&
      /^\s*text-align:\s*(left|center|right|justify)\s*;?\s*$/.test(value)
    );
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

/** 公告与彩种规则共用格式白名单，分别限制可见文字长度和 MySQL TEXT 字节数。 */
export function richText(value, label, limit, images = null) {
  check(typeof value === "string", label + "须为文本");
  const raw = value.trim();
  if (!raw.startsWith(prefix)) {
    check(value.length <= limit, label + "不能超过 " + limit + " 字");
    return value;
  }
  check(Buffer.byteLength(raw) <= 65535, label + "格式过多，请简化格式");
  const fragment = parseFragment(raw.slice(prefix.length));
  let text = "";
  // 禁止脚本、外部资源和事件属性，限制嵌套避免深层列表耗尽调用栈。
  function visit(node, depth) {
    if (node.nodeName === "#text") {
      text += node.value;
      return;
    }
    // 图片只接受广告专用上传接口的相对地址，拒绝外链、内联数据、事件和额外属性。
    if (images && node.tagName === "img") {
      const attr = node.attrs[0];
      const match =
        attr?.name === "src" &&
        /^\/api\/ad-images\/([a-f0-9]{64})\.webp$/.exec(attr.value);
      check(
        depth <= 32 && node.attrs.length === 1 && match,
        "请使用广告上传的站内图片",
      );
      images.add(match[1]);
      return;
    }
    check(
      depth <= 32 &&
        allowed.has(node.tagName) &&
        node.attrs.every((attr) => validAttribute(node.tagName, attr)),
      label + "包含不支持的格式",
    );
    for (const child of node.childNodes) visit(child, depth + 1);
  }
  for (const child of fragment.childNodes) visit(child, 1);
  check(text.length <= limit, label + "不能超过 " + limit + " 字");
  const result = prefix + serialize(fragment);
  check(Buffer.byteLength(result) <= 65535, label + "格式过多，请简化格式");
  return text.trim() || images?.size ? result : "";
}
