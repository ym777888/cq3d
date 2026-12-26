import { startLottery } from "../src/lottery-runtime.js";
import { gameMonitor } from "../src/monitor.js";
import { createServer } from "node:http";
import { createRoomFixture } from "../src/room-fixture.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import WebSocket from "ws";
import { createApp } from "../src/app.js";
import { token, digest } from "../src/core.js";

/** 只对 check-db 创建的升级临时库造数，默认两名会员，可显式启用千连接验证。 */
test(
  "群聊鉴权、按彩种订阅、断点恢复、房间隔离与名单隐私",
  { timeout: 120000 },
  async (t) => {
    const socketPath = process.env.TEST_MYSQL_SOCKET;
    assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
    process.env.NODE_ENV = "production";
    const pool = mysql.createPool({
      socketPath,
      database: "upgraded",
      timezone: "Z",
      user: "root",
      supportBigNumbers: true,
      bigNumberStrings: true,
      connectionLimit: 8,
    });
    const count = process.env.ROOM_LOAD === "1" ? 1000 : 2,
      keys = Array.from({ length: count }, () => token());
    let now = 10000;
    const fixture = createRoomFixture(pool, () => now);
    const app = createApp(pool, undefined, () => now, fixture);
    const worker = await startLottery(pool, () => now, false);

    const server = createServer(app);
    const live = app.locals.live;
    live.attach(server);
    server.listen(0, "127.0.0.1");
    const sockets = new Set();
    t.after(async () => {
      for (const s of sockets) s.terminate();
      server.close();
      await worker.close();
      await pool.end();
    });
    await once(server, "listening");
    await assert.rejects(
      startLottery(pool, () => now),
      /已有开奖服务/,
    );
    const host = "127.0.0.1:" + server.address().port,
      origin = "http://" + host,
      game = "加拿大PC28";
    const names = keys.map((_, i) => "roomtest" + i);
    await pool.query("INSERT INTO members(login,password_hash) VALUES ?", [
      names.map((n) => [n, token()]),
    ]);
    const [users] = await pool.query(
      "SELECT id FROM members WHERE login LIKE 'roomtest%' ORDER BY id",
    );
    await pool.query(
      "INSERT INTO auth_sessions(digest,member_id,expires_at) VALUES ?",
      [
        keys.map((k, i) => [
          digest(k),
          users[i].id,
          i % 2 === 0 ? null : new Date(Date.now() + 3600000),
        ]),
      ],
    );
    const cookie = (i) => "cq3d_member=" + keys[i];
    async function post(i, op, extra = {}) {
      const res = await fetch(origin + "/api/" + op, {
        method: "POST",
        headers: {
          cookie: cookie(i),
          "content-type": "application/json",
          "x-cq3d": "1",
        },
        body: JSON.stringify({
          role: "member",
          account: names[i],
          game,
          ...extra,
        }),
      });
      assert.equal(res.status, 200, op);
      return res.json();
    }
    // 模拟生产反向代理，外部页面为 HTTPS，内部连接使用回环端口。
    const secureOrigin = "https://" + host;
    function open(i, site = secureOrigin) {
      const ws = new WebSocket("ws://" + host + "/api/room/live", {
        origin: site,
        headers: { cookie: cookie(i) },
      });
      sockets.add(ws);
      ws.on("close", () => sockets.delete(ws));
      ws.on("error", () => {});
      return ws;
    }
    for (const [i, site] of [
      [-1, secureOrigin],
      [0, origin],
      [0, "https://invalid.example"],
    ]) {
      const bad = open(i, site);
      await assert.rejects(once(bad, "open"), /403/);
    }
    function wait(ws, accept) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(Error("未收到预期事件")),
          10000,
        );
        function read(raw) {
          const event = JSON.parse(raw);
          if (accept(event)) {
            clearTimeout(timeout);
            ws.off("message", read);
            resolve(event);
          }
        }
        ws.on("message", read);
      });
    }
    function subscribe(
      ws,
      { epoch, self, seq },
      title = game,
      roomTest = false,
    ) {
      const done = wait(ws, (p) => p.ready || p.reset);
      ws.send(
        JSON.stringify({
          type: "subscribe",
          game: title,
          epoch,
          self,
          seq,
          roomTest,
        }),
      );
      return done;
    }
    const start = performance.now(),
      clients = [];
    for (let i = 0; i < count; i += 25) {
      await Promise.all(
        keys.slice(i, i + 25).map(async (_, j) => {
          const snap = await post(i + j, "room");
          const ws = open(i + j);
          await once(ws, "open");
          assert.ok((await subscribe(ws, snap)).ready);
          clients[i + j] = ws;
        }),
      );
    }
    const joined = performance.now();
    assert.equal(sockets.size, count);
    const before = await post(0, "room");
    assert.deepEqual(before.messages, []);
    assert.ok(!("members" in before));
    await post(0, "avatar", { avatar: 36 });
    assert.equal((await post(0, "room")).seq, before.seq);
    const deliveries = clients.map((ws) => wait(ws, (p) => p.replace));
    live.publish(game, { replace: true, messages: [] });
    const sent = await Promise.all(deliveries);
    const replay = open(0);
    await once(replay, "open");
    const missed = wait(replay, (p) => p.replace);
    await subscribe(replay, before);
    assert.deepEqual(await missed, sent[0]);
    assert.ok((await subscribe(replay, { ...before, epoch: "expired" })).reset);
    const second = await post(0, "room", { game: "福彩3D" });
    await subscribe(replay, second, "福彩3D");
    assert.equal(live.online().total, count);
    assert.equal(live.online().byGame.fc3d, 1);
    assert.equal(live.online().byGame.pc28, count);
    const foreign = [];
    replay.on("message", (raw) => foreign.push(JSON.parse(raw)));
    const update = wait(replay, (p) => p.replace);
    live.publish("福彩3D", { replace: true, messages: [] });
    await update;
    assert.ok(!foreign.some((p) => p.game === game));
    // 已在房间中的会员跟随管理员开关，同房新连接也收到测试快照。
    await pool.query(
      "INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES('pc28','和值','10',2,9.50,10.50,1)",
    );
    await pool.query(
      "UPDATE games SET enabled=1,cycle_seconds=180,hours_mode='custom',hours_zone='UTC',opens_local='00:00',closes_local='23:59' WHERE game='pc28'",
    );
    // 等待正式开盘推送后再记录序号，避免 HTTP 先于异步历史查询返回。
    const opened = wait(clients[0], (p) => p.phase === "已开盘");
    await worker.tick();
    await live.cycles.reload();
    await opened;
    const a = await post(0, "room");
    assert.equal(a.phase, "已开盘");
    const b = await post(1, "room");
    const roster = wait(clients[0], (p) => p.feed?.enabled);
    fixture.set("pc28", true);
    assert.ok(!("members" in (await roster).feed));
    const both = clients
      .slice(0, 2)
      .map((ws) => wait(ws, (p) => p.feed?.message));
    const [one, two] = await Promise.all(both);
    assert.deepEqual(one, two);
    assert.match(one.feed.message.name, /^模拟[0-9]{3}$/);
    assert.equal(one.feed.message.cents, 1000);
    assert.equal(one.feed.message.type, "bet");
    assert.equal(one.feed.message.period, a.period);
    assert.ok(!foreign.some((p) => p.feed));
    const history = wait(replay, (p) => p.feed?.enabled);
    await subscribe(replay, a);
    assert.deepEqual((await history).feed.messages[0], one.feed.message);
    assert.equal(live.online().byGame.pc28, count);
    assert.equal(live.online().byGame.fc3d, 0);
    const stopped = wait(replay, (p) => p.feed?.enabled === false);
    fixture.set("pc28", false);
    assert.deepEqual((await stopped).feed.messages, []);
    const clean = await post(0, "room");
    assert.ok(!("members" in clean));
    assert.deepEqual(
      clean.messages.map((m) => m.type),
      ["start"],
    );
    assert.equal(clean.seq, a.seq);
    await subscribe(replay, clean);
    await subscribe(clients[1], b);
    // 推进服务端时钟，核对真实 WebSocket 过渡、重入幂等和期次落库，不能写入任何开奖结果。
    async function move(at, phase) {
      const next = wait(replay, (p) => p.phase === phase);
      now = at;
      await worker.tick();
      await live.cycles.reload();
      return await next;
    }
    // 两笔有效注单来自同一会员，另一会员的撤单不能计入金额和人数。
    await pool.query(
      "INSERT INTO order_batches(member_id,request_key,game,period,source) VALUES (?,UUID(),'pc28',?,'selection'),(?,UUID(),'pc28',?,'selection')",
      [users[0].id, a.period, users[1].id, a.period],
    );
    for (const [member, amount, cancel] of [
      [users[0].id, 10, false],
      [users[0].id, 9.75, false],
      [users[1].id, 10, true],
    ]) {
      await pool.query(
        "INSERT INTO orders(batch_id,game,play,option_key,selection,odds_snapshot,rebate_snapshot,amount,state,finished_at) SELECT id,'pc28','和值','10',JSON_ARRAY('10'),2,0,?,?,? FROM order_batches WHERE member_id=? AND game='pc28' AND period=?",
        [
          amount,
          cancel ? "cancelled" : "pending",
          cancel ? new Date() : null,
          member,
          a.period,
        ],
      );
    }
    await pool.query(
      "UPDATE order_batches SET created_at=? WHERE game='pc28' AND period=?",
      [new Date(9000), a.period],
    );
    const posted = (await post(0, "room")).messages.filter(
      (m) => m.type === "bet",
    );
    assert.deepEqual(
      posted.map((m) => m.cents),
      [1000, 975],
    );
    assert.ok(
      posted.every((m) => m.name.startsWith("***") && !("member_id" in m)),
    );
    const monitor = async () =>
      (await gameMonitor(pool, live, () => now)).games.find(
        (g) => g.game === "pc28",
      );
    const entry = await monitor();
    assert.equal(entry.amount, 19.75);
    assert.equal(entry.players, 1);
    assert.equal(entry.online, count);
    const sealed = await move(150000, "封盘待开奖");
    assert.equal(sealed.period, a.period);
    assert.equal(sealed.messages.at(-1).type, "stop");
    const preparing = await move(180000, "新一期准备");
    assert.notEqual(preparing.period, a.period);
    assert.equal(preparing.deadline, 184000);
    const reopened = await move(184000, "已开盘");
    assert.equal(reopened.period, preparing.period);
    const nextStats = await monitor();
    assert.equal(nextStats.amount, 0);
    assert.equal(nextStats.previous.period, a.period);
    assert.equal(nextStats.previous.digits, null);
    await worker.tick();
    await live.cycles.reload();
    const [states] = await pool.query(
      "SELECT state FROM periods WHERE game='pc28' AND site_generated=1 ORDER BY draw_at",
    );
    assert.deepEqual(
      states.map((p) => p.state),
      ["closed", "open"],
    );
    assert.equal(
      (await pool.query("SELECT * FROM draw_results WHERE game='pc28'"))[0]
        .length,
      0,
    );
    await pool.query("UPDATE games SET enabled=0 WHERE game='pc28'");
    assert.equal((await move(185000, "已停用")).period, null);
    const closed = once(replay, "close");
    await post(0, "logout");
    assert.equal((await closed)[0], 4401);
    for (const socket of sockets) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
    await pool.query("UPDATE games SET enabled=1 WHERE game='pc28'");
    now = 364000;
    await worker.tick();
    await live.cycles.reload();
    assert.notEqual(live.cycles.get("pc28").period, reopened.period);
    // 停止 API 后独立开奖时钟仍可推进。失去发布锁时，即使快照未过期也不能继续受理。
    assert.equal((await live.cycles.forOrder(pool, "pc28")).state, "open");
    now += 5001;
    assert.equal(live.cycles.get("pc28").state, "idle");
    await worker.tick();
    await live.cycles.reload();
    assert.equal(live.cycles.get("pc28").state, "open");
    await worker.close();
    assert.equal((await live.cycles.forOrder(pool, "pc28")).state, "idle");
    await live.cycles.reload();
    assert.equal(live.cycles.online(), false);
  },
);

/** 消费已提交的结算通知，重复读取不重新推送，旧版本和非持锁者不得发布开盘。 */
test("跨进程结算通知按批次去重并检查配置和锁归属", async () => {
  const { lotteryReader } = await import("../src/lottery-runtime.js");
  const snapshot = {
    revision: "0",
    at: 100,
    health: { pc28: { last: 100 } },
    cycles: { pc28: { state: "open" } },
    titles: { pc28: "PC28" },
    changes: [{ serial: 1, ids: ["7"] }],
  };
  const row = { snapshot, revision: "0", owner_id: "12", holder: "12" };
  const pool = { execute: async () => [[row]] };
  const messages = [];
  const reader = lotteryReader(
    pool,
    () => 100,
    () => {},
    (ids) => messages.push([...ids]),
    () => {},
  );
  await reader.tick();
  await reader.tick();
  assert.deepEqual(messages, [["7"]]);
  assert.equal(reader.get("pc28").state, "open");
  row.revision = "1";
  await reader.tick();
  assert.equal(reader.get("pc28").state, "idle");
  row.revision = "0";
  row.holder = "13";
  await reader.tick();
  assert.equal(reader.online(), false);
});
