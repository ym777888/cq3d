/** 仅带此标记的内容按富文本读取，旧文本里的标签保持字面含义。 */
export const richPrefix = "<!--cq3d:rich-->";

/** 表格只显示可读文字，使用惰性模板提取文本，不挂载任何 HTML 节点。 */
export function richPreview(value) {
  if (!value?.startsWith(richPrefix)) return value;
  const template = document.createElement("template");
  template.innerHTML = value.slice(richPrefix.length);
  for (const block of template.content.querySelectorAll("br,p,h3"))
    block.after(" ");
  for (const img of template.content.querySelectorAll("img"))
    img.replaceWith("[图片]");
  return template.content.textContent.trim();
}

/** 源码、粘贴和上传共用站内图片路径校验。 */
export const adImagePath = /^\/api\/ad-images\/([a-f0-9]{64})\.webp$/;

const tags = new Set("p br h3 span strong em u s ol ul li".split(" "));

/** 源码预览与服务端富文本格式保持一致，避免切回编辑器时静默丢弃不支持的格式。 */
export function supportedAttribute(tag, name, value) {
  if (tag === "p" || tag === "h3")
    return (
      name === "style" &&
      /^\s*text-align:\s*(left|center|right|justify)\s*;?\s*$/.test(value)
    );
  if (tag === "ol") return name === "start" && /^-?\d{1,9}$/.test(value);
  if (tag !== "span" || name !== "style") return false;
  const styles = value
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    styles.length > 0 &&
    styles.length <= 2 &&
    styles.every((style) => {
      if (/^font-size:\s*(?:1[2-9]|2\d|3[0-6])px$/.test(style)) return true;
      if (/^color:\s*#[a-f\d]{6}$/i.test(style)) return true;
      const rgb = /^color:\s*rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/.exec(
        style,
      );
      return !!rgb && rgb.slice(1).every((n) => Number(n) <= 255);
    })
  );
}

/** 只在惰性模板中解析源码，未通过检查的内容不送入可视编辑器。 */
export function inspectSource(html, allowImages = false) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const text = template.content.textContent;
  function inspect(parent, depth) {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (depth > 32) return "HTML 嵌套不能超过 32 层";
      const tag = child.localName;
      if (tag === "img" && allowImages) {
        if (
          child.attributes.length !== 1 ||
          !adImagePath.test(child.getAttribute("src"))
        )
          return "请使用广告上传的站内图片";
        continue;
      }
      if (!tags.has(tag))
        return tag
          ? "不支持的 HTML 标签 <" + tag + ">"
          : "正文不支持 HTML 注释";
      for (const attr of child.attributes)
        if (!supportedAttribute(tag, attr.name, attr.value))
          return "不支持 <" + tag + "> 的属性或样式 " + attr.name;
      const error = inspect(child, depth + 1);
      if (error) return error;
    }
    return "";
  }
  return {
    text,
    hasImage: !!template.content.querySelector("img"),
    error: inspect(template.content, 1),
    html: template.innerHTML,
  };
}
