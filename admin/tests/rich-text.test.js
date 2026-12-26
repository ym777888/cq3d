import { test } from "node:test";
import assert from "node:assert/strict";
import { supportedAttribute } from "../src/rich-text.js";

test("公告 HTML 源码校验字号、颜色和列表序号", () => {
  assert.ok(supportedAttribute("ol", "start", "3"));
  assert.ok(
    supportedAttribute("span", "style", "color: #aa1122; font-size: 24px;"),
  );
  assert.ok(supportedAttribute("span", "style", "color: rgb(255, 0, 0)"));
  for (const style of [
    "color: rgb(256, 0, 0)",
    "font-size: 37px",
    "display:none",
    "background:url(x)",
  ])
    assert.equal(supportedAttribute("span", "style", style), false);
  assert.equal(supportedAttribute("p", "onclick", "bad()"), false);
});

test("仅段落、标题可设置四种对齐，禁止夹带其他样式", () => {
  for (const tag of ["p", "h3"]) {
    for (const align of ["left", "center", "right", "justify"])
      assert.ok(supportedAttribute(tag, "style", "text-align: " + align + ";"));
    for (const value of ["text-align:start", "text-align:left;display:none"])
      assert.equal(supportedAttribute(tag, "style", value), false);
  }
  assert.equal(supportedAttribute("span", "style", "text-align:center"), false);
});
