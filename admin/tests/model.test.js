import { test } from "node:test";
import assert from "node:assert/strict";
import { memberRows, stats, parseDrawUrl } from "../src/model.js";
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

test("会员总输赢跨日累计，隔离会员并排除撤销及未结算注单", () => {
  const [a, b, c] = memberRows(
    {
      members: ["a", "b", "c"].map((member) => ({ member })),
      tasks: [],
      orders: [
        {
          member: "a",
          status: "已结算",
          amount: 20,
          prize: 0,
          finished: "2026/12/26 23:59:59",
        },
        {
          member: "a",
          status: "已结算",
          amount: 10,
          prize: 18.25,
          finished: "2026/12/27 00:00:00",
        },
        { member: "a", status: "未结算", amount: 50 },
        { member: "a", status: "已撤销", amount: 80 },
        {
          member: "b",
          status: "已结算",
          amount: 1,
          prize: 3,
          finished: "2026/12/26 10:00:00",
        },
      ],
    },
    "2026-12-27",
  );
  assert.deepEqual([a.today, a.totalNet, a.pending], [8.25, -11.75, 50]);
  assert.deepEqual([b.today, b.totalNet, c.totalNet], [0, 2, 0]);
});
