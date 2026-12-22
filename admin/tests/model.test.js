import { test } from "node:test";
import assert from "node:assert/strict";
import { stats, parseDrawUrl } from "../src/model.js";
test("没有订单时所有统计均为零", () =>
  assert.deepEqual(stats([]), {
    count: 0,
    amount: 0,
    pending: 0,
    prize: 0,
    net: 0,
  }));
test("已撤销不参与汇总，未结算不计输赢", () => {
  assert.deepEqual(
    stats([
      { status: "已撤销", amount: 30 },
      { status: "未结算", amount: 50 },
      { status: "已结算", amount: 10, prize: 18 },
    ]),
    { count: 2, amount: 60, pending: 50, prize: 18, net: 8 },
  );
});
test("官方查询链接允许清空，拒绝危险或不完整的网址", () => {
  assert.equal(
    parseDrawUrl("  https://example.org/开奖?q=3#result  "),
    "https://example.org/开奖?q=3#result",
  );
  assert.equal(parseDrawUrl(" "), null);
  for (const value of [
    "javascript:alert(1)",
    "//example.org",
    "https://",
    "https://a@b.com",
    "http://a b",
    "https://example.org/" + "a".repeat(2048),
  ])
    assert.throws(() => parseDrawUrl(value));
});
