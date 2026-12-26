import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { playsFor } from "../src/play-registry.js";
import { ids } from "../src/byw.js";
import { drawGame } from "../src/draw-source.js";
import { sealApi } from "../src/draw-api.js";
import { pcBook, submitPcOrder } from "../src/pc-order.js";
import { requestSettlement } from "../src/lottery-admin.js";
import { startLottery } from "../src/lottery-runtime.js";
import { settlePcOrders } from "../src/pc-settlement.js";
import { savePcFeed } from "../src/pc28-feed.js";

const threeGames = ["ca3d", "bingo", "fc3d", "pl3"];

test("六个彩种的目录、选项和判奖函数彼此独立", () => {
  const games = [...threeGames, "pc28", "cqssc"].map(playsFor);
  assert.equal(new Set(games.map((v) => v.catalog)).size, 6);
  assert.equal(new Set(games.map((v) => v.winners)).size, 6);
  const options = games.flatMap((v) => v.catalog);
  assert.equal(new Set(options).size, options.length);
});

for (const game of threeGames)
  test(game + " 三球判奖覆盖全部 1000 种结果及跨零顺子", () => {
    const { catalog, winners: threeWinners } = playsFor(game);
    const choices = new Set(catalog.map((v) => v.play + "/" + v.choice));
    assert.equal(choices.size, 74);
    assert.throws(() => threeWinners("1234"));
    const counts = {};
    for (let i = 0; i < 1000; i++) {
      const wins = threeWinners(String(i).padStart(3, "0"));
      for (const key of wins) assert(choices.has(key), key);
      const keys = [...wins].filter((k) => k.startsWith("3连/"));
      assert.equal(keys.length, 1);
      counts[keys[0]] = (counts[keys[0]] || 0) + 1;
    }
    assert.deepEqual(counts, {
      "3连/豹子": 10,
      "3连/对子": 270,
      "3连/顺子": 60,
      "3连/半顺": 360,
      "3连/杂六": 300,
    });
    for (const n of ["901", "089", "210"])
      assert(threeWinners(n).has("3连/顺子"));
    for (const k of [
      "第一球/4",
      "第一球/小",
      "第二球/大",
      "第三球/双",
      "跨度/2",
      "总和/龙虎/和",
      "总和/龙虎/总和大",
      "3连/对子",
    ])
      assert(threeWinners("464").has(k), k);
    assert(threeWinners("490").has("总和/龙虎/总和小"));
    assert(threeWinners("390").has("3连/半顺"));
  });

test("五房间同号独立扣款，错误来源不派彩，正式结果按原报价只结一次", async (t) => {
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
  process.env.DRAW_API_KEY = randomBytes(32).toString("base64");
  const pool = mysql.createPool({
    socketPath,
    database: "three_test",
    user: "root",
    timezone: "Z",
  });
  t.after(() => pool.end());
  const [{ insertId: id }] = await pool.query(
    "INSERT INTO members(login,password_hash) VALUES('threeTest','x')",
  );
  await pool.query("INSERT INTO wallets(member_id,balance) VALUES(?,100)", [
    id,
  ]);
  const period = "2026200",
    at = Date.now() - 120000,
    draw = at + 60000;
  await pool.query(
    "UPDATE global_parameters SET param_value='2' WHERE param_key='bet.round'",
  );
  for (const game of threeGames) {
    const book = await pcBook(pool, false, game);
    assert.equal(book.length, 74);
    const latest = sealApi(
      game,
      "latest",
      "https://api1.byw.bet/api?p=json&token=fixture&t=" + ids[game],
    );
    await pool.query(
      "UPDATE games SET enabled=1,latest_draw_api=?,close_seconds=10 WHERE game=?",
      [latest, game],
    );
    await pool.query(
      "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES(?,?,?,?,?,'open')",
      [
        drawGame(game),
        period,
        new Date(at - 10000),
        new Date(draw - 10000),
        new Date(draw),
      ],
    );
    const live = {
      cycles: {
        forOrder: (_, code) =>
          code === game && {
            period,
            feed: true,
            state: "open",
            closes: draw - 10000,
          },
      },
      refreshGame: (code) => assert.equal(code, game),
    };
    const draft = {
      account: "threeTest",
      game,
      source: "chat",
      period,
      requestKey: randomUUID(),
      items: [
        { label: "第一球 9", odds: "8.0000", cents: 100 },
        { label: "3连 顺子", odds: "13.0000", cents: 100 },
      ],
    };
    const submit = (patch = {}) =>
      submitPcOrder(
        pool,
        { id, login: draft.account },
        { ...draft, ...patch },
        live,
        () => at,
      );
    await assert.rejects(submit({ source: "selection" }), /未开放/);
    await assert.rejects(
      submit({ items: [{ ...draft.items[0], odds: "9.0000" }] }),
      /赔率/,
    );
    // 同时提交两个不同编号的满额订单，只能一单通过，重试获同一回执。
    const keys = [draft.requestKey, randomUUID()];
    const attempts = await Promise.allSettled(
      keys.map((requestKey) => submit({ requestKey })),
    );
    const accepted = attempts.findIndex((r) => r.status === "fulfilled");
    assert.notEqual(accepted, -1);
    assert.match(attempts[1 - accepted].reason.message, /已达到每轮最大限注/);
    assert.deepEqual(
      await submit({ requestKey: keys[accepted] }),
      attempts[accepted].value,
    );
    const quote = await pcBook(pool, false, game, { memberId: id, period });
    assert.equal(quote.remainingCents, 0);
    assert.equal(quote.rates.length, 74);
    assert(quote.balance < 100);
    assert.equal(
      (await pcBook(pool, false, game, { memberId: id, period: "2026201" }))
        .remainingCents,
      200,
    );
    if (game === "ca3d") {
      // 同一笔官方开奖，PC28 的 901 不计顺子，3D 的 901 计顺子。
      await pool.query(
        "UPDATE games SET enabled=1,latest_draw_api=?,close_seconds=10 WHERE game='pc28'",
        [
          sealApi(
            "pc28",
            "latest",
            "https://api1.byw.bet/api?p=json&token=fixture&t=130",
          ),
        ],
      );
      await pool.query(
        "INSERT INTO play_rules(game,play,option_key,odds,enabled) VALUES('pc28','主势盘','顺子',13,1)",
      );
      await submitPcOrder(
        pool,
        { id, login: draft.account },
        {
          ...draft,
          game: "pc28",
          requestKey: randomUUID(),
          items: [{ label: "顺子", odds: "13.0000", cents: 100 }],
        },
        {
          cycles: { forOrder: () => live.cycles.forOrder(null, game) },
          refreshGame: () => {},
        },
        () => at,
      );
    }
    await pool.query("UPDATE play_rules SET odds=2 WHERE game=?", [game]);
    const [[source]] = await pool.query(
      "SELECT game,latest_draw_api,dated_draw_api FROM games WHERE game=?",
      [game],
    );
    assert(
      await savePcFeed(
        pool,
        source,
        {
          list: [{ period, digits: game === "pl3" ? "111" : "901", at: draw }],
        },
        Date.now(),
      ),
    );
  }
  await pool.query(
    "UPDATE draw_results SET source_code='invalid' WHERE game='pc28'",
  );
  assert.deepEqual(await settlePcOrders(pool), { settled: 3, failed: 0 });
  await pool.query(
    "UPDATE draw_results SET source_code='byw-130' WHERE game='pc28'",
  );
  assert.equal((await settlePcOrders(pool)).settled, 2);
  assert.equal((await settlePcOrders(pool)).settled, 0);
  const [[wallet]] = await pool.query(
    "SELECT balance FROM wallets WHERE member_id=?",
    [id],
  );
  assert.equal(Number(wallet.balance), 100 - 9 + 3 * 21);
});

test("已录入的随机编码绑定五球独立目录，正式开奖只派奖一次", async (t) => {
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
  const pool = mysql.createPool({
    socketPath,
    database: "three_test",
    user: "root",
    timezone: "Z",
  });
  t.after(() => pool.end());
  const { bindGames } = await import("../src/play-registry.js");
  const game = "g1234567890abcd",
    period = "20250101001",
    draw = Date.parse("2025-01-01T00:30:00+08:00"),
    at = draw - 60000;
  const latest = sealApi(
    game,
    "latest",
    "https://api1.byw.bet/api?p=json&token=fixture&t=4",
  );
  await pool.query(
    "INSERT INTO games(game,title,enabled,latest_draw_api,close_seconds,cycle_seconds) VALUES(?,'重庆时时彩',1,?,30,1200)",
    [game, latest],
  );
  await pool.query("UPDATE games SET draw_config=? WHERE game=?", [
    JSON.stringify({ type: "4", digits: 5 }),
    game,
  ]);
  await bindGames(pool);
  assert.equal((await pcBook(pool, true, game)).length, 115);
  assert.equal((await pcBook(pool, false, game)).length, 0);
  const [{ insertId: id }] = await pool.query(
    "INSERT INTO members(login,password_hash) VALUES('fiveTest','x')",
  );
  await pool.query("INSERT INTO wallets(member_id,balance) VALUES(?,100)", [
    id,
  ]);
  await pool.query(
    "INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES(?,'梭哈','顺子',3,1,10,1),(?,'中三','顺子',14,1,10,1)",
    [game, game],
  );
  const source = { game, latest_draw_api: latest, dated_draw_api: null };
  await savePcFeed(
    pool,
    source,
    {
      list: [{ period: "20241231059", at: draw - 2400000, digits: "00000" }],
      next: { period, draw },
    },
    at,
  );
  await submitPcOrder(
    pool,
    { id, login: "fiveTest" },
    {
      account: "fiveTest",
      game,
      period,
      source: "chat",
      requestKey: randomUUID(),
      items: [
        { label: "梭哈 顺子", odds: "3.0000", cents: 100 },
        { label: "中三 顺子", odds: "14.0000", cents: 100 },
      ],
    },
    {
      cycles: {
        forOrder: () => ({
          period,
          feed: true,
          state: "open",
          closes: draw - 30000,
        }),
      },
      refreshGame: () => {},
    },
    () => at,
  );
  await savePcFeed(
    pool,
    source,
    { list: [{ period, at: draw, digits: "89012" }] },
    draw + 5000,
  );
  // 历史主单的两条明细共用一次手动请求，先模拟服务离线和扣款异常。
  const [lines] = await pool.query(
    "SELECT id,batch_id FROM orders WHERE game=? ORDER BY id",
    [game],
  );
  const [{ insertId: operator }] = await pool.query(
    "INSERT INTO operators(login,password_hash,role_code) VALUES('fixtureRetry','x','admin')",
  );
  const retry = (line) =>
    requestSettlement(pool, () => draw + 5000, operator, line.id);
  await assert.rejects(retry(lines[0]), /离线/);
  // 关闭测试库采集，错误来源阻止首次自动扫描结算测试单。
  await pool.query("UPDATE games SET enabled=0");
  await pool.query(
    "UPDATE draw_results SET source_code='invalid' WHERE game=?",
    [game],
  );
  let worker = await startLottery(pool, () => draw + 5000, false);
  try {
    await assert.rejects(retry(lines[0]), /正式开奖结果/);
    await pool.query(
      "UPDATE draw_results SET source_code='byw-4' WHERE game=?",
      [game],
    );
    // 模拟数据库已升级但持锁进程仍是旧版本，必须拒绝新增无人处理的请求。
    const oldHeartbeat = () =>
      pool.query(
        "UPDATE lottery_runtime SET snapshot=JSON_REMOVE(snapshot,'$.manualSettlement') WHERE id=1",
      );
    await oldHeartbeat();
    await assert.rejects(retry(lines[0]), /更新并重启开奖服务/);
    const [[count]] = await pool.query(
      "SELECT COUNT(*) n FROM manual_settlements",
    );
    assert.equal(+count.n, 0);
    await worker.tick();
    /** 等待请求提交后驱动真实开奖心跳，不直接调用结算内部方法。 */
    async function consume(restart = false) {
      for (let i = 0; i < 100; i++) {
        const [[job]] = await pool.query(
          "SELECT id FROM manual_settlements WHERE state='pending'",
        );
        if (job) {
          if (!restart) return worker.tick();
          await oldHeartbeat();
          await assert.rejects(retry(lines[0]), /已排队/);
          await worker.close();
          worker = await startLottery(pool, () => draw + 5000, false);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail("未找到手动结算请求");
    }
    await pool.query("UPDATE orders SET amount=2 WHERE id=?", [lines[0].id]);
    const [failed] = await Promise.all([retry(lines[0]), consume()]);
    assert.equal(failed.state, "failed");
    assert.match(failed.message, /扣款/);
    const [[before]] = await pool.query(
      "SELECT balance FROM wallets WHERE member_id=?",
      [id],
    );
    assert.equal(+before.balance, 98);
    await pool.query("UPDATE orders SET amount=1 WHERE id=?", [lines[0].id]);
    const [first, second] = await Promise.all([
      retry(lines[0]),
      retry(lines[1]),
      consume(true),
    ]);
    assert.equal(first.state, "done");
    assert.equal(second.state, "done");
    await worker.tick();
    const [[runtime]] = await pool.query(
      "SELECT snapshot FROM lottery_runtime WHERE id=1",
    );
    assert.deepEqual(
      runtime.snapshot.changes.flatMap((change) => change.ids),
      [String(id)],
    );
    await assert.rejects(retry(lines[0]), /已结算/);
    const [[audit]] = await pool.query(
      "SELECT COUNT(*) n FROM audit_events WHERE operator_id=?",
      [operator],
    );
    assert.equal(+audit.n, 4);
  } finally {
    await worker.close();
  }
  assert.equal((await settlePcOrders(pool)).settled, 0);
  const [[wallet]] = await pool.query(
    "SELECT balance FROM wallets WHERE member_id=?",
    [id],
  );
  assert.equal(+wallet.balance, 100 - 2 + 3 + 14);
  // 已有手动配置时整批拒绝，不能用参考报价覆盖原规则。
  const { insertSscPrices } = await import("../src/cqssc-odds.js");
  await assert.rejects(insertSscPrices(pool, game, true), {
    code: "ER_DUP_ENTRY",
  });
  const retained = await pcBook(pool, false, game);
  assert.equal(retained.length, 2);
  assert.equal(retained.find((v) => v.play === "梭哈").odds, "3.0000");
  assert.equal(retained.find((v) => v.play === "中三").odds, "14.0000");
});
