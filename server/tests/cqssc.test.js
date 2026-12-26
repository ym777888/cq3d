import test from "node:test";
import assert from "node:assert/strict";
import { sscCatalog, sscWinners } from "../src/cqssc-play.js";
import { dayPlan, plannedPeriod, nextPeriod } from "../src/draw-plan.js";
const source = {
  game: "random",
  type: "4",
  start: "00:10",
  end: "23:50",
  cycleSeconds: 1200,
  collection: {
    digits: 5,
    numbering: "date3",
    breakStart: "03:10",
    breakEnd: "07:10",
  },
};
const plan = dayPlan(source);
const sscPeriod = (at, n) => plannedPeriod(plan, at, n);
const nextSsc = (period) => nextPeriod(plan, period);
import { cycleAt } from "../src/game-cycle.js";
import { parsePcFeed } from "../src/pc28-feed.js";
import { missingDates } from "../src/draw-history.js";

const at = Date.parse("2026-12-31T00:00:00+08:00");
test("每日59期、休市、跨年重编与补漏", () => {
  const game = {
    code: "random",
    collection: source.collection,
    enabled: 1,
    mode: "reference",
    zone: "Asia/Shanghai",
    start: "00:10",
    end: "23:50",
    cycleSeconds: 1200,
    seconds: 30,
  };
  const records = [];
  for (let n = 1; n <= 59; n++) {
    const { period, draw } = sscPeriod(at, n);
    assert.equal(cycleAt(game, draw - 30000).period, "S" + period);
    assert.equal(cycleAt(game, draw - 30000).state, "closed");
    assert.equal(cycleAt(game, draw - 30001).state, "open");
    if (n > 1)
      assert.deepEqual(nextSsc(records.at(-1).period), { period, draw });
    records.push({ period, at: draw, digits: "12345" });
  }
  assert.equal(cycleAt(game, at + 190 * 60000).phase, "休市");
  assert.equal(cycleAt(game, at + 429 * 60000).phase, "休市");
  assert.equal(cycleAt(game, at + 430 * 60000).period, "S20261231010");
  assert.equal(cycleAt(game, at + 1430 * 60000).phase, "非运营时段");
  assert.equal(nextSsc("20261231059").period, "20270101001");
  const gaps = () =>
    missingDates(records, at + 86399000, source).includes("20261231");
  assert(!gaps());
  records.splice(13, 1);
  assert(gaps());
});
test("正式五球接口校验序号、休市与跨年", () => {
  const fmt = (t) =>
    new Date(t + 28800000).toISOString().slice(0, 19).replace("T", " ");
  for (const n of [9, 10, 59]) {
    const data = [n, n - 1].map((i) => {
      const { draw, period } = sscPeriod(at, i);
      return {
        expect: period,
        opencode: "0,1,2,3,4",
        opentime: fmt(draw + 2000),
      };
    });
    const next = nextSsc(data[0].expect);
    const parse = () =>
      parsePcFeed(
        { type: 4, rows: 2, data, nexttime: fmt(next.draw) },
        sscPeriod(at, n).draw + 5000,
        undefined,
        source,
      );
    assert.deepEqual(parse().next, next);
    next.draw += 300000;
    assert.equal(parse().next, null);
    data[0].opencode = "1,2,3";
    assert.throws(parse);
  }
});
test("五球目录及斗牛、梭哈、前三中三后三、总和龙虎", () => {
  assert.equal(new Set(sscCatalog.map((v) => v.label)).size, 115);
  for (const [digits, bull] of Object.entries({
    "00026": "牛8",
    "02818": "牛9",
    68628: "牛牛",
    23500: "牛牛",
    26378: "没牛",
    15286: "没牛",
    "00000": "牛牛",
    11111: "没牛",
  })) {
    const keys = sscWinners(digits);
    assert(keys.has("斗牛/" + bull), digits);
    assert.equal(
      [...keys].filter((k) => k.startsWith("斗牛/")).length,
      bull === "没牛" ? 1 : 3,
    );
  }
  for (const [digits, hand] of Object.entries({
    23456: "顺子",
    89012: "顺子",
    90123: "顺子",
    58769: "散号",
    11111: "五条",
    22122: "四条",
    11222: "葫芦",
    11213: "三条",
    31212: "两对",
    11234: "一对",
  }))
    assert(sscWinners(digits).has("梭哈/" + hand), digits);
  for (const key of [
    "前三/顺子",
    "中三/半顺",
    "后三/对子",
    "第五球/7",
    "总和/龙虎/总和大",
    "总和/龙虎/龙",
  ])
    assert(sscWinners("90177").has(key), key);
  assert(sscWinners("55525").has("总和/龙虎/总和小"));
  assert.throws(() => sscWinners("123"));
});

test("中三只看第二至第四球，五种牌型互斥且跨零成顺", () => {
  for (const [digits, choice] of Object.entries({
    17772: "豹子",
    59014: "顺子",
    63379: "对子",
    80158: "半顺",
    71357: "杂六",
  })) {
    const middle = [...sscWinners(digits)].filter((k) => k.startsWith("中三/"));
    assert.deepEqual(middle, ["中三/" + choice], digits);
  }
});

test("参考赔率与球位、三球形态和特殊玩法逐项匹配", async () => {
  const { sscPrices } = await import("../src/cqssc-odds.js");
  const rates = sscPrices();
  const map = new Map(rates.map((v) => [v.play + "/" + v.choice, +v.odds]));
  assert.equal(map.size, sscCatalog.length);
  for (const v of sscCatalog) assert(map.has(v.play + "/" + v.choice));
  for (const n of "一二三四五") {
    for (const k of "0123456789")
      assert.equal(map.get("第" + n + "球/" + k), 9.88);
    for (const k of "大小单双")
      assert.equal(map.get("第" + n + "球/" + k), 1.98);
  }
  const prices = (play, keys) =>
    keys.split(" ").map((k) => map.get(play + "/" + k));
  for (const play of ["前三", "中三", "后三"])
    assert.deepEqual(
      prices(play, "豹子 顺子 对子 半顺 杂六"),
      [80, 14, 3, 2.5, 2.5],
    );
  assert.deepEqual(
    prices("总和/龙虎", "总和大 总和小 总和单 总和双 虎 龙 和"),
    [1.98, 1.98, 1.98, 1.98, 1.98, 1.98, 9],
  );
  assert.deepEqual(
    prices(
      "斗牛",
      "没牛 牛1 牛2 牛3 牛4 牛5 牛6 牛7 牛8 牛9 牛牛 牛大 牛小 牛单 牛双",
    ),
    [2.1, ...Array(10).fill(10.88), 1.99, 1.99, 1.99, 1.99],
  );
  assert.deepEqual(
    prices("梭哈", "五条 四条 葫芦 顺子 三条 两对 一对 散号"),
    [99, 99, 70, 60, 10.9, 7.3, 1.86, 2.86],
  );
});
