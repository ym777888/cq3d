import {
  historyStart,
  missingDates as missingBySource,
  pageRows,
  verifyPage,
  pruneDraws,
  createHistoryJob,
} from "../src/draw-history.js";
import { settlePcOrders, pcWinners, pcPrize } from "../src/pc-settlement.js";
import test from "node:test";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { randomBytes } from "node:crypto";
import { activeSources } from "../src/draw-source.js";
import { sealApi } from "../src/draw-api.js";
import {
  createPcFeed,
  pcSource,
  parsePcFeed as parseBySource,
  savePcFeed,
} from "../src/pc28-feed.js";
import { createCycles } from "../src/game-cycle.js";
import { records } from "../src/orders.js";
import { roomHistory, roomWinners } from "../src/room.js";
// 独立解析测试显式提供数据库中保存的协议参数。
const sources = {
  pc28: { game: "pc28", type: "130", cycleSeconds: 210 },
  bingo: {
    game: "bingo",
    type: "136",
    cycleSeconds: 300,
    start: "07:00",
    end: "23:55",
    zone: "Asia/Taipei",
    collection: { digits: 3 },
  },
  fc3d: { game: "fc3d", type: "21", cycleSeconds: 86400 },
  pl3: { game: "pl3", type: "25", cycleSeconds: 86400 },
};
const missingDates = (records, now, code = "pc28") =>
  missingBySource(records, now, sources[code]);
const parsePcFeed = (data, now, date, code = "pc28") =>
  parseBySource(data, now, date, sources[code]);
const data = {
  rows: 2,
  type: "130",
  nexttime: "2025-12-20 02:15:30",
  data: [
    { expect: "3520627", opencode: "7,1,3", opentime: "2025-12-20 02:12:05" },
    { expect: "3520626", opencode: "0,7,4", opentime: "2025-12-20 02:08:33" },
  ],
};
const at = Date.parse("2025-12-20T02:13:00+08:00");
test("PC28 只接收正式源，拒绝试用、错彩种、过期和伪造数据", () => {
  assert.equal(pcSource("https://api.byw.bet/test?t=130&p=json"), null);
  for (const patch of [
    { type: 136 },
    { message: "试用首位随机" },
    { rows: 3 },
    { data: [data.data[0], data.data[0]] },
  ])
    assert.throws(() => parsePcFeed({ ...data, ...patch }, at));
  assert.throws(() => parsePcFeed(data, at - 60000));
  assert.throws(() => parsePcFeed(data, at + 3600000));
  assert.equal(
    parsePcFeed({ ...data, nexttime: "2025-12-20 04:00:00" }, at).next,
    null,
  );
});
test("仅历史补采允许相邻期延迟发布，保留原始号码和时间", () => {
  const batch = (time, expect = "3520626") => ({
    ...data,
    data: [
      { ...data.data[1], expect, opentime: "2025-12-20 " + time },
      data.data[0],
    ],
  });
  const { list } = parsePcFeed(batch("02:12:08"), at, "20251220");
  assert.deepEqual(
    list.map((r) => [r.period, r.digits]),
    [
      ["3520627", "713"],
      ["3520626", "074"],
    ],
  );
  assert.equal(list[1].at - list[0].at, 3000);
  assert.throws(() => parsePcFeed(batch("02:12:08"), at), /乱序/);
  assert.throws(() => parsePcFeed(batch("02:12:36"), at, "20251220"), /乱序/);
  assert.throws(
    () => parsePcFeed(batch("02:12:08", "3520625"), at, "20251220"),
    /乱序/,
  );
  assert.throws(
    () => parsePcFeed(batch("02:12:08", "3520627"), at, "20251220"),
    /重复/,
  );
  assert.throws(() => parsePcFeed(batch("02:12:08"), at, "20251219"), /无效/);
});
test("正式期号幂等落库，房间历史、封盘、等待及停用隔离", async (t) => {
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
  process.env.DRAW_API_KEY = randomBytes(32).toString("base64");
  const pool = mysql.createPool({
    socketPath,
    database: "legacy",
    user: "root",
    timezone: "Z",
  });
  t.after(() => pool.end());
  const latest = sealApi(
    "pc28",
    "latest",
    "http://api1.byw.bet/api?p=json&t=130&token=fixture",
  );
  assert.equal(pcSource(latest).protocol, "https:");
  await pool.query(
    "UPDATE games SET enabled=1,latest_draw_api=? WHERE game='pc28'",
    [latest],
  );
  const [[source]] = await pool.query(
    "SELECT latest_draw_api,dated_draw_api FROM games WHERE game='pc28'",
  );
  await pool.query(
    "UPDATE games SET enabled=1,hours_mode='custom',hours_zone='UTC',opens_local='00:00',closes_local='23:59',close_seconds=30 WHERE game='ca3d'",
  );
  const alias = sealApi(
    "ca3d",
    "latest",
    "http://api1.byw.bet/api?p=json&t=130&token=fixture",
  );
  await pool.query("UPDATE games SET latest_draw_api=? WHERE game='ca3d'", [
    alias,
  ]);
  assert.deepEqual(
    (await activeSources(pool, "latest")).map((g) => g.game),
    ["pc28"],
  );
  const batch = parsePcFeed(data, at);
  let now = at;
  const cycles = createCycles(
    pool,
    () => now,
    () => {},
  );
  await cycles.tick();
  assert.equal(cycles.get("pc28").period, null);
  assert.equal(cycles.get("ca3d").period, null);
  await savePcFeed(pool, source, batch, at);
  await savePcFeed(pool, source, batch, at);
  await cycles.reload();
  const current = cycles.get("pc28");
  assert.equal(current.period, "3520628");
  assert.equal(current.state, "open");
  await pool.query("SET time_zone='+08:00'");
  const history = await roomHistory(pool, "pc28", current, at);
  assert.equal(
    history.messages.find((m) => m.id === "draw3520627").at,
    Date.parse("2025-12-20T02:12:05+08:00"),
  );
  assert.deepEqual(
    history.messages.filter((m) => m.type === "draw").map((m) => m.nums),
    [
      [0, 7, 4],
      [7, 1, 3],
    ],
  );
  assert.equal(history.draw, Date.parse("2025-12-20T02:15:30+08:00"));
  assert.equal(history.draw - history.closes, 30000);
  const three = cycles.get("ca3d");
  assert.equal(three.period, current.period);
  assert.equal(three.draw, current.draw);
  assert.equal(three.site, false);
  assert.deepEqual(await roomHistory(pool, "ca3d", three, at), history);
  await pool.query("UPDATE games SET enabled=0 WHERE game='pc28'");
  await cycles.reload();
  assert.equal(cycles.get("pc28").phase, "已停用");
  assert.equal(cycles.get("ca3d").period, current.period);
  assert.equal(await savePcFeed(pool, source, batch, at), false);
  const only = await activeSources(pool, "latest");
  assert.deepEqual(
    only.map((g) => g.game),
    ["ca3d"],
  );
  assert.equal(await savePcFeed(pool, only[0], batch, at), true);
  await pool.query("UPDATE games SET enabled=1 WHERE game='pc28'");
  await cycles.reload();
  // 即使上期结果的发布时间晚于本期开盘，也不能把开盘排到旧期结果之前。
  const late = await roomHistory(
    pool,
    "pc28",
    {
      ...current,
      opens: history.messages.find((m) => m.id === "draw3520627").at - 5000,
    },
    at,
  );
  assert.deepEqual(
    late.messages.slice(-3).map((m) => m.id),
    ["stop3520627", "draw3520627", "start3520628"],
  );
  const memberId = await verifyOrders(pool, cycles, current, history.closes);
  const independent = await roomHistory(pool, "ca3d", three, at);
  assert.ok(!independent.messages.some((m) => m.type === "bet"));
  now = history.closes;
  await cycles.reload();
  assert.equal(cycles.get("pc28").state, "closed");
  now = history.draw + 1000;
  await cycles.reload();
  assert.equal(cycles.get("pc28").phase, "等待接口开奖");
  assert.equal(cycles.get("ca3d").phase, "等待接口开奖");
  assert.equal(cycles.get("ca3d").period, current.period);
  assert.equal(cycles.get("pc28").period, "3520628");
  assert.deepEqual(await settlePcOrders(pool), { settled: 0, failed: 0 });
  // 在开奖后第 1 秒重启，等到第 5 秒才请求。旧结果记等待，再等 5 秒收到本期。
  let reads = 0,
    notices = 0;
  const fresh = {
    ...data,
    nexttime: "2025-12-20 02:19:00",
    data: [
      {
        expect: current.period,
        opencode: "7,7,0",
        opentime: "2025-12-20 02:15:30",
      },
      data.data[0],
    ],
  };
  const feed = createPcFeed(
    pool,
    () => now,
    () => {
      notices++;
    },
    {},
    async () => JSON.stringify(++reads === 1 ? data : fresh),
  );
  await feed.poll();
  now = history.draw + 4999;
  await feed.poll();
  assert.equal(reads, 0);
  now++;
  await feed.poll();
  assert.equal(reads, 1);
  assert.equal(notices, 0);
  now += 4999;
  await feed.poll();
  assert.equal(reads, 1);
  now++;
  await feed.poll();
  assert.equal(reads, 2);
  assert.equal(notices, 1);
  now = history.draw + 210000 + 4999;
  await feed.poll();
  assert.equal(reads, 2);
  feed.close();
  const [attempts] = await pool.query(
    "SELECT expected_period,period,outcome FROM lottery_fetch_logs WHERE kind='latest' ORDER BY id",
  );
  assert.deepEqual(
    attempts.map((r) => [r.expected_period, r.period, r.outcome]),
    [
      [current.period, "3520627", "waiting"],
      [current.period, current.period, "ok"],
    ],
  );
  // 十五天后清理，无订单的旧结果可删除，未结算期次和结果必须保留。
  const later = at + 15 * 86400000;
  const pruned = await pruneDraws(pool, later);
  assert.equal(pruned.results, 2);
  assert.equal(await roomWinners(pool, "pc28", current.period), null);
  await verifySettlement(pool, memberId);
  assert.deepEqual(await roomWinners(pool, "pc28", current.period), [
    { name: "***est", prize: "19.95" },
  ]);
  assert.deepEqual(await roomWinners(pool, "ca3d", current.period), []);
  await verifyWinnerRanking(pool, current.period);
  assert.equal((await pruneDraws(pool, later)).results, 1);
  const [[linked]] = await pool.query(
    "SELECT COUNT(*) n FROM periods WHERE game='pc28' AND period=?",
    [current.period],
  );
  assert.equal(Number(linked.n), 1);
  assert.equal((await pruneDraws(pool, later)).results, 0);
  // 通过后台已配置的日期地址重新补采缺失期号，不访问外网。
  const dated = sealApi(
    "pc28",
    "date",
    "https://api1.byw.bet/api?p=json&t=130&date={date}&token=fixture",
  );
  await pool.query(
    "UPDATE games SET official_draw_url='https://www.byw.bet/lottery/canada-pc28.html',dated_draw_api=? WHERE game='pc28'",
    [dated],
  );
  let calls = 0,
    refreshed = 0;
  const job = createHistoryJob(
    pool,
    () => at,
    () => {
      refreshed++;
    },
    async (url) => {
      calls++;
      if (url.hostname === "www.byw.bet") return pageHtml;
      assert.equal(url.searchParams.get("date"), "20251220");
      // 相邻的较早期次迟发三秒，不应使当日其他记录被丢弃。
      return JSON.stringify({
        ...data,
        data: [
          data.data[0],
          { ...data.data[1], opentime: "2025-12-20 02:12:08" },
        ],
      });
    },
  );
  await job.poll();
  await job.poll();
  job.close();
  assert.equal(calls, 2);
  assert.equal(refreshed, 1);
  const [logs] = await pool.query(
    "SELECT kind,outcome,period,digits,row_count FROM lottery_fetch_logs WHERE kind<>'latest' ORDER BY id",
  );
  assert.deepEqual(
    logs.map((r) => r.kind),
    ["page", "date"],
  );
  assert.equal(logs[1].digits, "713");
  assert.equal(logs[1].row_count, 2);
  assert.ok(logs.every((r) => r.outcome === "ok"));
  source.dated_draw_api = dated;
  const [[back]] = await pool.query(
    "SELECT COUNT(*) n FROM draw_results WHERE game='pc28'",
  );
  assert.equal(Number(back.n), 2);
  batch.list[0].digits = "000";
  await assert.rejects(savePcFeed(pool, source, batch, at), /冲突/);
  await pool.query("UPDATE games SET enabled=0 WHERE game IN ('pc28','ca3d')");
  assert.equal(await savePcFeed(pool, source, batch, at), false);
  // 三种不同的正式源同轮处理。两个日彩允许期号相同，但号码和数据库记录必须独立。
  const latestAt = Date.parse("2026-12-22T05:00:00+08:00");
  const fixtures = {
    bingo: ["136", "115072065", "23:56:06", "07:05:00", "5,5,1"],
    fc3d: ["21", "2026341", "21:20:53", "21:15:00", "2,5,3"],
    pl3: ["25", "2026341", "21:17:00", "21:16:00", "0,8,1"],
  };
  for (const [game, [type]] of Object.entries(fixtures)) {
    const url = "https://api1.byw.bet/api?p=json&t=" + type + "&token=fixture";
    await pool.query(
      "UPDATE games SET enabled=1,latest_draw_api=?,dated_draw_api=? WHERE game=?",
      [
        sealApi(game, "latest", url),
        sealApi(game, "date", url + "&date={date}"),
        game,
      ],
    );
  }
  const called = [];
  const multi = createPcFeed(
    pool,
    () => latestAt,
    () => {},
    {},
    async (url) => {
      const type = url.searchParams.get("t");
      const [, period, time, nexttime, opencode] = Object.values(fixtures).find(
        (x) => x[0] === type,
      );
      called.push(type);
      return JSON.stringify({
        type,
        rows: 2,
        nexttime: "2026-12-22 " + nexttime,
        data: [
          { expect: period, opencode, opentime: "2026-12-21 " + time },
          {
            expect: String(+period - 1),
            opencode,
            opentime:
              type === "136" ? "2026-12-21 23:51:01" : "2026-12-20 " + time,
          },
        ],
      });
    },
  );
  await multi.poll();
  await multi.poll();
  multi.close();
  assert.deepEqual(called.sort(), ["136", "21", "25"]);
  for (const [game, [type, period, , nexttime, digits]] of Object.entries(
    fixtures,
  )) {
    const [[r]] = await pool.query(
      "SELECT digits,source_code FROM draw_results WHERE game=? AND period=?",
      [game, period],
    );
    assert.equal(r.digits, digits.replaceAll(",", ""));
    assert.equal(r.source_code, "byw-" + type);
    const [[p]] = await pool.query(
      "SELECT draw_at FROM periods WHERE game=? AND period=?",
      [game, String(+period + 1)],
    );
    assert.equal(+p.draw_at, Date.parse("2026-12-22T" + nexttime + "+08:00"));
  }
  const dateJobs = await activeSources(pool, "date", "20261221");
  assert.deepEqual(
    dateJobs.map((j) => j.game),
    ["bingo", "fc3d", "pl3"],
  );
  assert.throws(() => parsePcFeed(data, at, undefined, "bingo"));
});

import { pcBook, setPcRule, submitPcOrder } from "../src/pc-order.js";
/** 使用隔离库中的接口期次，核对两种来源、重复回执及钱包流水。 */
async function verifyOrders(pool, cycles, current, close) {
  const [{ insertId: id }] = await pool.query(
    "INSERT INTO members(login,password_hash) VALUES('orderTest','x')",
  );
  const [{ insertId: op }] = await pool.query(
    "INSERT INTO operators(login,password_hash,role_code) VALUES('orderOp','x','admin')",
  );
  await pool.query("INSERT INTO wallets(member_id,balance) VALUES(?,100)", [
    id,
  ]);
  const user = { id, login: "orderTest" };
  const live = {
    cycles: { forOrder: (_c, code) => cycles.get(code) },
    refreshGame(code) {
      assert.equal(code, "pc28");
    },
  };
  const first = { label: "大", odds: "1.9000", cents: 1050 },
    second = { label: "和值17", odds: "13.5000", cents: 2000 };
  const draft = {
    game: "pc28",
    account: user.login,
    period: current.period,
    source: "chat",
    requestKey: randomBytes(16).toString("hex"),
    items: [first, second],
  };
  const submit = (patch = {}, time = at) =>
    submitPcOrder(pool, user, { ...draft, ...patch }, live, () => time);
  const config = {
    label: "大",
    odds: 1.9,
    minimum: 2,
    maximum: 100,
    enabled: true,
  };
  assert.ok((await pcBook(pool, true)).some((v) => v.label === "大"));
  await setPcRule(pool, op, config);
  await assert.rejects(submit(), /未开放/);
  await setPcRule(pool, op, { ...config, label: "和值17", odds: 13.5 });
  assert.ok((await pcBook(pool)).some((v) => v.label === "和值17"));
  // 会员报价与实际扣款必须同时受全局上下限约束。
  await pool.query(
    "UPDATE global_parameters SET param_value='11' WHERE param_key='bet.min'",
  );
  assert.equal(
    (await pcBook(pool)).find((v) => v.label === "大").minimum,
    "11.00",
  );
  await assert.rejects(submit(), /限额/);
  await pool.query(
    "UPDATE global_parameters SET param_value='1' WHERE param_key='bet.min'",
  );
  await pool.query(
    "UPDATE global_parameters SET param_value='15' WHERE param_key='bet.max'",
  );
  await assert.rejects(submit(), /限额/);
  await pool.query(
    "UPDATE global_parameters SET param_value='100000' WHERE param_key='bet.max'",
  );
  await assert.rejects(submit({}, close), /封盘/);
  await assert.rejects(
    submit({ items: [{ ...first, odds: "2.0000" }] }),
    /赔率/,
  );
  for (const cents of [150, 10001])
    await assert.rejects(submit({ items: [{ ...first, cents }] }), /限额/);
  await assert.rejects(
    submit({ items: [first, { ...second, cents: 10000 }] }),
    /不足/,
  );
  const [one, two] = await Promise.all([submit(), submit()]);
  assert.deepEqual(one, two);
  assert.equal(one.balance, 69.5);
  assert.deepEqual(await submit({}, close), one);
  await assert.rejects(submit({ items: [second] }), /其他注单/);
  const click = {
    source: "selection",
    requestKey: randomBytes(16).toString("hex"),
    items: [first],
  };
  // 聊天版已下注 30.50 元，点击版再下 10.50 元，精确到分核对跨入口累计。
  await pool.query(
    "UPDATE global_parameters SET param_value='40.99' WHERE param_key='bet.round'",
  );
  await assert.rejects(submit(click), /已达到每轮最大限注 40.99.*30.50.*10.50/);
  const remaining = async () =>
    (
      await pcBook(pool, false, "pc28", {
        memberId: id,
        period: current.period,
      })
    ).remainingCents;
  assert.equal(await remaining(), 1049);
  // 会员覆盖值可超过全局，历史下注继续占用额度。
  await pool.query("UPDATE members SET round_limit=41 WHERE id=?", [id]);
  assert.equal(await remaining(), 1050);
  assert.equal((await submit(click)).balance, 59);
  assert.equal(await remaining(), 0);
  await pool.query("UPDATE members SET round_limit=NULL WHERE id=?", [id]);
  assert.equal(await remaining(), 0);
  assert.equal((await submit(click)).balance, 59);
  await pool.query(
    "UPDATE global_parameters SET param_value='' WHERE param_key='bet.round'",
  );
  await setPcRule(pool, op, { ...config, enabled: false });
  await assert.rejects(
    submit({ ...click, requestKey: randomBytes(16).toString("hex") }),
    /未开放/,
  );
  const [[ledger]] = await pool.query(
    "SELECT count(*) n,sum(delta) amount FROM ledger_entries WHERE member_id=?",
    [id],
  );
  assert.equal(Number(ledger.n), 2);
  assert.equal(Number(ledger.amount), -41);
  const [[count]] = await pool.query(
    "SELECT count(*) n FROM orders o JOIN order_batches b ON o.batch_id=b.id WHERE b.member_id=? AND o.state='pending'",
    [id],
  );
  assert.equal(Number(count.n), 3);
  const room = await roomHistory(pool, "pc28", current, at);
  assert.deepEqual(
    room.messages
      .filter((v) => v.type === "bet")
      .map((v) => [v.label, v.cents]),
    [
      ["大", 1050],
      ["和值17", 2000],
      ["大", 1050],
    ],
  );
  return id;
}

/** 用回滚事务验证去重在截取前十之前执行，且待结算的小额注单也会阻止提前播报。 */
async function verifyWinnerRanking(pool, period) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    for (let i = 1; i <= 12; i++) {
      const [{ insertId: member }] = await c.query(
        "INSERT INTO members(login,password_hash) VALUES(?, 'x')",
        ["rank" + String(i).padStart(3, "0")],
      );
      const [{ insertId: batch }] = await c.query(
        "INSERT INTO order_batches(member_id,request_key,game,period,source) VALUES(?,UUID(),'pc28',?,'selection')",
        [member, period],
      );
      for (const value of [i * 100, i * 100 - 1])
        await c.query(
          "INSERT INTO orders(batch_id,game,play,option_key,selection,odds_snapshot,rebate_snapshot,amount,state,prize,finished_at) VALUES(?,'pc28','主势盘','大',JSON_ARRAY(),1,0,?,'settled',?,UTC_TIMESTAMP())",
          [batch, value, value],
        );
    }
    assert.deepEqual(
      await roomWinners(c, "pc28", period),
      Array.from({ length: 10 }, (_, i) => ({
        name: "***" + String(12 - i).padStart(3, "0"),
        prize: ((12 - i) * 100).toFixed(2),
      })),
    );
    await c.query(
      "UPDATE orders SET state='pending',prize=0,finished_at=NULL WHERE game='pc28' AND prize=99 AND batch_id IN (SELECT id FROM order_batches WHERE game='pc28' AND period=?)",
      [period],
    );
    assert.equal(await roomWinners(c, "pc28", period), null);
  } finally {
    await c.rollback();
    c.release();
  }
}

/** 在正式下单的隔离数据上模拟并发结算与重复扫描。 */
async function verifySettlement(pool, id) {
  await pool.query(
    "UPDATE play_rules SET odds=12 WHERE game='pc28' AND option_key='大'",
  );
  // 调价后仍按每笔原始金额及成交赔率回显，聊天多选与点击版单注共用查询。
  const prices = async () =>
    (await records(pool, id)).orders.map((o) => [o.amount, o.odds]);
  const expected = [
    [10.5, "1.9000"],
    [20, "13.5000"],
    [10.5, "1.9000"],
  ];
  assert.deepEqual(await prices(), expected);
  // 模拟钱包写入故障，验证已更新的订单和已插入的派奖流水也会回滚。
  await pool.query(
    "CREATE TRIGGER fail_wallet BEFORE UPDATE ON wallets FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test failure'",
  );
  try {
    assert.deepEqual(await settlePcOrders(pool), { settled: 0, failed: 2 });
    const [[pending]] = await pool.query(
      "SELECT count(*) n FROM orders WHERE game='pc28' AND state='pending'",
    );
    assert.equal(Number(pending.n), 3);
    const [[payout]] = await pool.query(
      "SELECT count(*) n FROM ledger_entries WHERE member_id=? AND kind='payout'",
      [id],
    );
    assert.equal(Number(payout.n), 0);
  } finally {
    await pool.query("DROP TRIGGER fail_wallet");
  }
  const changed = [];
  const stats = await Promise.all(
    [1, 2].map(() => settlePcOrders(pool, (ids) => changed.push(...ids))),
  );
  assert.equal(
    stats.reduce((n, v) => n + v.failed, 0),
    0,
  );
  assert.equal(
    stats.reduce((n, v) => n + v.settled, 0),
    2,
  );
  assert.ok(changed.includes(String(id)));
  assert.deepEqual(await prices(), expected);
  assert.deepEqual(await settlePcOrders(pool), { settled: 0, failed: 0 });
  const [lines] = await pool.query(
    "SELECT o.prize,o.state FROM orders o JOIN order_batches b ON b.id=o.batch_id WHERE b.member_id=? ORDER BY o.id",
    [id],
  );
  assert.deepEqual(
    lines.map((o) => o.prize),
    ["19.95", "0.00", "19.95"],
  );
  assert.ok(lines.every((o) => o.state === "settled"));
  const [[wallet]] = await pool.query(
    "SELECT balance FROM wallets WHERE member_id=?",
    [id],
  );
  assert.equal(wallet.balance, "98.90");
  const [credits] = await pool.query(
    "SELECT delta FROM ledger_entries WHERE member_id=? AND kind='payout'",
    [id],
  );
  assert.deepEqual(
    credits.map((v) => v.delta),
    ["19.95", "19.95"],
  );
}

test("PC28 全部三球组合覆盖 91 个选项和关键边界", () => {
  const all = new Set();
  for (let i = 0; i < 1000; i++) {
    const digits = String(i).padStart(3, "0");
    const hit = pcWinners(digits);
    for (const k of hit) all.add(k);
    const sum = Array.from(digits, Number).reduce((a, b) => a + b);
    assert.ok(hit.has("和值/" + sum));
    assert.ok(hit.has("主势盘/" + (sum <= 13 ? "小" : "大")));
    assert.equal([...hit].filter((x) => x.endsWith("波")).length, 1);
    assert.equal([...hit].filter((x) => x.startsWith("定位/")).length, 9);
  }
  assert.equal(all.size, 91);
  for (const [d, k] of [
    ["310", "极小"],
    ["599", "极大"],
    ["132", "顺子"],
    ["998", "对子"],
    ["333", "豹子"],
    ["744", "闲对"],
    ["418", "闲"],
    ["445", "庄对"],
    ["919", "和"],
    ["310", "蓝波"],
    ["922", "红波"],
    ["999", "绿波"],
    ["854", "庄"],
  ])
    assert.ok(pcWinners(d).has("主势盘/" + k));
  for (const d of ["890", "901", "122"])
    assert.ok(!pcWinners(d).has("主势盘/顺子"));
  assert.throws(() => pcWinners("7x4"));
  const triple = pcWinners("333");
  for (const pick of ["庄", "闲", "对子"])
    assert.ok(!triple.has("主势盘/" + pick));
  for (const pick of ["和", "豹子", "庄对", "闲对"])
    assert.ok(triple.has("主势盘/" + pick));
  assert.equal(pcPrize("2.50", "1.8060"), 452n);
  assert.equal(pcPrize("1.00", "1.8049"), 180n);
  assert.equal(pcPrize("100000.00", "99999999.9999"), 999999999999000n);
});

test("开奖历史按北京时间跨年滚动，识别整日、内部与跨日缺口", () => {
  const now = Date.parse("2026-01-08T10:00:00+08:00");
  const start = Date.parse("2025-12-25T00:00:00+08:00");
  assert.equal(historyStart(now), start);
  assert.equal(missingDates([], now).length, 15);
  const records = [];
  for (let i = 0; i < 15; i++) {
    const midnight = start + i * 86400000;
    for (const at of [midnight + 60000, i === 14 ? now : midnight + 86300000]) {
      records.push({ at, period: String(records.length + 1), digits: "000" });
    }
  }
  assert.deepEqual(missingDates(records, now), []);
  const gap = (index) =>
    records.map((r, i) => ({
      ...r,
      period: String(i + 1 + Number(i >= index)),
    }));
  assert.deepEqual(missingDates(gap(1), now), ["20251225"]);
  assert.deepEqual(missingDates(gap(2), now), ["20251226", "20251225"]);
  assert.deepEqual(missingDates(records.slice(2), now), ["20251225"]);
});

const pageHtml =
  '<tr><td class="issue block">3520627</td><td class="time block">2025-12-20 02:12:05</td><td class="col-sum-group col-sum-total">11</td></tr>';
test("开奖网页只核对相同期次，拒绝和值和时间冲突", () => {
  const page = pageRows(pageHtml);
  const batch = parsePcFeed(data, at);
  verifyPage(page, batch);
  assert.throws(() => pageRows("unavailable"));
  batch.list[0].digits = "222";
  assert.throws(() => verifyPage(page, batch), /冲突/);
  batch.list[0].digits = "713";
  batch.list[0].at += 60000;
  assert.throws(() => verifyPage(page, batch), /冲突/);
});

test("日彩未到开奖时刻与宾果夜间休市均不误报，已排期且逾期未开仍需补采", () => {
  const now = Date.parse("2026-12-22T05:00:00+08:00");
  const daily = [],
    bingo = [];
  for (let i = 0; i < 14; i++) {
    const midnight = historyStart(now) + i * 86400000;
    daily.push({
      at: midnight + 21 * 3600000,
      digits: "001",
      period: String(100 + i),
    });
    for (const min of [425, 1435]) {
      bingo.push({
        at: midnight + min * 60000,
        digits: "001",
        period: String(100 + bingo.length),
      });
    }
  }
  for (const code of ["pl3", "fc3d"]) {
    assert.deepEqual(missingDates(daily, now, code), []);
    assert.deepEqual(missingDates(daily.slice(1), now, code), ["20261208"]);
    assert.deepEqual(
      missingDates([...daily, { at: now - 90000, period: "114" }], now, code),
      ["20261222"],
    );
  }
  assert.deepEqual(missingDates(bingo, now, "bingo"), []);
  assert.deepEqual(missingDates(bingo.slice(1), now, "bingo"), ["20261208"]);
  assert.deepEqual(missingDates(bingo, now + 3 * 3600000, "bingo"), [
    "20261222",
  ]);
});

test("单个彩种停用或接口未适配不会影响其他正式任务", async () => {
  const fake = {
    execute: async () => [
      [
        { game: "bingo", latest_draw_api: "v1:broken" },
        {
          game: "pl3",
          latest_draw_api: "https://api.byw.bet/test?t=25&p=json",
        },
        {
          game: "fc3d",
          collection: { type: "21" },
          latest_draw_api:
            "https://api1.byw.bet/api?t=136&p=json&token=fixture",
        },
        {
          game: "ca3d",
          latest_draw_api:
            "https://api1.byw.bet/api?t=130&p=json&token=fixture",
        },
      ],
    ],
  };
  assert.deepEqual(
    (await activeSources(fake, "latest")).map((g) => g.game),
    ["ca3d"],
  );
});

test("宾果只对完整连续的一天接受单期迟发，保留发布时间，拒绝残缺、过迟和实时乱序", () => {
  const first = Date.parse("2026-12-13T07:05:00+08:00");
  const data = Array.from({ length: 203 }, (_, i) => ({
    expect: String(115070239 + i),
    opencode: "0,1,2",
    opentime: new Date(first + i * 300000 + 28800000 + 60000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " "),
  }));
  data[159].opentime = "2026-12-13 21:05:04";
  const body = { type: 136, rows: 203, data };
  const parse = () => parsePcFeed(body, first + 86400000, "20261213", "bingo");
  const delayed = parse().list.find((r) => r.period === data[159].expect);
  assert.equal(delayed.at, Date.parse("2026-12-13T21:05:04+08:00"));
  assert.equal(delayed.planned, first + 159 * 300000);
  assert.throws(
    () => parsePcFeed(body, first + 86400000, undefined, "bingo"),
    /乱序/,
  );
  assert.throws(
    () =>
      parsePcFeed(
        { ...body, rows: 202, data: data.slice(1) },
        first + 86400000,
        "20261213",
        "bingo",
      ),
    /乱序/,
  );
  data[159].opentime = "2026-12-13 21:22:00";
  assert.throws(parse, /乱序/);
});

test("采集运行中新增未注册彩种，按四位配置采集、补采并拒绝过期请求", async (t) => {
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
  process.env.DRAW_API_KEY = randomBytes(32).toString("base64");
  const pool = mysql.createPool({
    socketPath,
    database: "legacy",
    user: "root",
    timezone: "Z",
  });
  t.after(() => pool.end());
  await pool.query("UPDATE games SET enabled=0");
  const now = () => Date.parse("2026-12-25T08:20:05+08:00");
  const calls = [];
  const read = async (url) => {
    const day = url.searchParams.get("date") || "20261225";
    calls.push(day);
    const date = day.replace(/^(....)(..)(..)$/, "$1-$2-$3");
    return JSON.stringify({
      type: 777,
      rows: 2,
      nexttime: date + " 08:30:00",
      data: [2, 1].map((i) => ({
        expect: day + "00" + i,
        opencode: "0,1,2,3",
        opentime: date + " 08:" + i + "0:01",
      })),
    });
  };
  const feed = createPcFeed(pool, now, () => {}, {}, read);
  const history = createHistoryJob(pool, now, () => {}, read);
  await feed.poll();
  await history.poll();
  assert.deepEqual(calls, []);
  const game = "dynamic4",
    url = "https://api1.byw.bet/api?t=777&p=json&token=fixture";
  const config = {
    digits: 4,
    delay: 5,
    numbering: "date3",
    breakStart: "09:00",
    breakEnd: "09:20",
  };
  await pool.query(
    "INSERT INTO games(game,title,enabled,close_seconds,cycle_seconds,hours_mode,hours_zone,opens_local,closes_local,latest_draw_api,dated_draw_api,draw_config) VALUES(?,?,1,30,600,'custom','Asia/Shanghai','08:00','10:00',?,?,?)",
    [
      game,
      "四位测试",
      sealApi(game, "latest", url),
      sealApi(game, "date", url + "&date={date}"),
      JSON.stringify(config),
    ],
  );
  const serial = {
    game,
    type: "777",
    start: "08:00",
    end: "10:00",
    cycleSeconds: 600,
    collection: { ...config, numbering: "serial" },
  };
  const resumed = {
    type: "777",
    rows: 2,
    nexttime: "2026-12-25 09:30:00",
    data: ["09:00", "08:50"].map((time, i) => ({
      expect: String(800010 - i),
      opencode: "0,1,2,3",
      opentime: "2026-12-25 " + time + ":01",
    })),
  };
  const parse = () =>
    parseBySource(
      resumed,
      Date.parse("2026-12-25T09:00:05+08:00"),
      undefined,
      serial,
    );
  assert.equal(parse().next.period, "800011");
  resumed.nexttime = "2026-12-25 09:10:00";
  assert.equal(parse().next, null);
  feed.reset();
  history.reset();
  await feed.poll();
  await history.poll();
  assert.deepEqual(calls, ["20261225", "20261224"]);
  const [records] = await pool.query(
    "SELECT digits FROM draw_results WHERE game=?",
    [game],
  );
  assert.deepEqual(
    records.map((r) => r.digits),
    Array(4).fill("0123"),
  );
  const [[next]] = await pool.query(
    "SELECT period FROM periods WHERE game=? AND state<>'drawn'",
    [game],
  );
  assert.equal(next.period, "20261225003");
  const [old] = await activeSources(pool, "latest");
  await pool.query("UPDATE games SET cycle_seconds=300 WHERE game=?", [game]);
  assert.equal(
    await savePcFeed(
      pool,
      old,
      { list: [{ period: "20261225003", digits: "4567", at: now() }] },
      now(),
    ),
    false,
  );
  await pool.query("UPDATE games SET enabled=0 WHERE game=?", [game]);
  feed.reset();
  await feed.poll();
  assert.equal(calls.length, 2);
});
