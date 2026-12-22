const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const code = ts.transpileModule(fs.readFileSync("src/room.ts", "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const api = {};
new Function("exports", code)(api);
const { parseRoomOrder } = api;

test("房间只把有效下注指令转为待核对明细，保留前导零", () => {
  assert.deepEqual(parseRoomOrder("和值22=65\n十大 100元", true), [
    { content: "聊天快译 · 和值22", amount: 65 },
    { content: "聊天快译 · 十大", amount: 100 },
  ]);
  assert.deepEqual(parseRoomOrder("直选 012 20.15", false), [
    { content: "聊天快译 · 直选 012", amount: 20.15 },
  ]);
});
test("普通文本、混入发言、跨彩种和越界指令整批拒绝", () => {
  for (const text of [
    "你好",
    "大=20\n你好",
    "和值28=20",
    "大=0",
    "大=100001",
    "大=1.009",
    "直选 123 20",
  ])
    assert.equal(parseRoomOrder(text, true), null);
  assert.equal(parseRoomOrder("和值22=65", false), null);
});
test("PC28 键盘整单解析并使用整数分", () => {
  assert.deepEqual(api.pcLines("大50\n和值17=20\n百位单 12.50"), [
    { label: "大", cents: 5000 },
    { label: "和值17", cents: 2000 },
    { label: "百单", cents: 1250 },
  ]);
  for (const text of [
    "大10\n你好",
    "和值28=2",
    "大1.001",
    "小-1",
    "大1\n".repeat(101),
  ])
    assert.throws(() => api.pcLines(text));
  assert.equal(api.stakeCents("100000.00"), 10000000);
  assert.equal(api.stakeCents("1e2"), 0);
});
