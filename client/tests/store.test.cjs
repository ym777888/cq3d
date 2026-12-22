const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const cache = new Map();
global.localStorage = {
  getItem: (k) => cache.get(k) || null,
  setItem: (k, v) => cache.set(k, v),
};
const code = ts.transpileModule(fs.readFileSync("src/store.ts", "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const runtime = { exports: {} };
new Function("require", "exports", "module", code)(
  require,
  runtime.exports,
  runtime,
);
test("空账号不注入额度、流水和开奖", () => {
  const { store, results } = runtime.exports;
  assert.equal(store.balance, 0);
  assert.deepEqual(store.ledger, []);
  assert.deepEqual(results("福彩3D"), []);
  store.draws = [
    {
      game: "福彩3D",
      period: "001",
      digits: "012",
      time: "2026/12/19 18:00:00",
    },
  ];
  assert.deepEqual(results("福彩3D")[0].nums, [0, 1, 2]);
  assert.equal(results("福彩3D")[0].sum, 3);
  assert.deepEqual(results("体彩排列3"), []);
});
test("主单按批次归并，撤单不计入有效金额", () => {
  const { orderGroups } = runtime.exports;
  const orders = [
    { id: "3", batch: "b", amount: 20, prize: 36, status: "已中奖" },
    { id: "2", batch: "b", amount: 10, prize: 0, status: "已撤销" },
    { id: "1", batch: "a", amount: 1, prize: 0, status: "未中奖" },
  ];
  const grouped = orderGroups(orders, false);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].count, 2);
  assert.equal(grouped[0].valid, 20);
  assert.equal(grouped[0].prize, 36);
  assert.equal(orderGroups(orders, true).length, 3);
});
test("跨日输赢归入北京时间的结算日，撤单与未结不参与", () => {
  const { todayProfit, businessDate } = runtime.exports;
  assert.equal(businessDate(Date.parse("2026-12-18T16:00:00Z")), "2026-12-19");
  const rows = ["已撤销", "未结算", "未中奖", "已中奖"].map((status, i) => ({
    status,
    amount: 10,
    prize: i === 3 ? 18 : 0,
    time: "2026/12/18 23:59:59",
    finished: "2026/12/19 00:01:00",
  }));
  assert.equal(todayProfit(rows, "2026-12-18"), 0);
  assert.equal(todayProfit(rows, "2026-12-19"), -2);
});

test("首页、切换及排序隐藏停用彩种，重新启用保留位置", () => {
  const { store, availableGames, mergeGameOrder } = runtime.exports;
  const original = store.gameOrder.slice();
  store.games = original.map((title, i) => ({ title, enabled: i < 2 ? 1 : 0 }));
  assert.deepEqual(availableGames.value, original.slice(0, 2));
  store.gameOrder = mergeGameOrder(original, [original[1], original[0]]);
  assert.deepEqual(availableGames.value, [original[1], original[0]]);
  store.games.forEach((g) => (g.enabled = 0));
  assert.deepEqual(availableGames.value, []);
  store.games.forEach((g) => (g.enabled = 1));
  assert.deepEqual(availableGames.value, [
    original[1],
    original[0],
    ...original.slice(2),
  ]);
});

test("大厅开奖倒计时支持跨小时、封盘、等待开奖和休市", () => {
  const { homeDrawLabel } = runtime.exports;
  const game = { draw: 3601000, phase: "封盘待开奖" };
  assert.equal(homeDrawLabel(game, 0), "开奖 01:00:01");
  assert.equal(homeDrawLabel(game, 3599999), "开奖 00:02");
  assert.equal(homeDrawLabel(game, 3601000), "等待开奖");
  assert.equal(homeDrawLabel({ draw: null, phase: "休市" }, 0), "休市");
  assert.equal(homeDrawLabel(undefined, 0), "—");
});

test("平台标题使用最近一次配置，空值不覆盖，禁用缓存时仍更新标签页", () => {
  const { cachedPlatformName, updatePlatformTitle } = runtime.exports;
  const prev = global.localStorage;
  global.document = { title: "登录" };
  try {
    assert.equal(cachedPlatformName(), "");
    updatePlatformTitle("平台甲");
    assert.equal(global.document.title, "平台甲");
    updatePlatformTitle(" ");
    assert.equal(cachedPlatformName(), "平台甲");
    global.localStorage = undefined;
    updatePlatformTitle("平台乙");
    assert.equal(global.document.title, "平台乙");
    assert.equal(cachedPlatformName(), "");
  } finally {
    global.localStorage = prev;
    delete global.document;
    cache.delete("cq3d-platform-name");
  }
});
