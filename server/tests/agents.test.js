import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { reviewFunds } from "../src/funds.js";
import { startLottery } from "../src/lottery-runtime.js";
import { openApi } from "../src/draw-api.js";
import { createRoomFixture } from "../src/room-fixture.js";
import { adjustBalance } from "../src/operations.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import sharp from "sharp";
import { createHttpServer } from "../src/app.js";

/** 只在 check-db 创建的临时 fresh 库中运行，无固定账号或生产验证码后门。 */
test("注册归属、正式数据查询及历史数据隔离", async (t) => {
  process.env.DRAW_API_KEY = randomBytes(32).toString("base64");
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  assert.match(socketPath || "", /^\/tmp\/cq3d\.[a-zA-Z0-9]+\/mysql\.sock$/);
  process.env.NODE_ENV = "development";
  const pool = mysql.createPool({
    socketPath,
    database: "fresh",
    timezone: "Z",
    user: "root",
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  // 与业务端的 UTC 日期参数一致，让默认时间戳与 UTC_TIMESTAMP 写入同一时间基准。
  pool.on("connection", (connection) => {
    connection.query("SET time_zone = '+00:00'");
  });
  const password = randomBytes(20).toString("hex");
  const answer = randomBytes(4).toString("hex");
  let now = 5000;
  let worker = await startLottery(pool, () => now);
  const server = createHttpServer(
    pool,
    () => ({ text: answer, data: "test" }),
    () => now,
    createRoomFixture(pool, () => now),
  ).listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await worker.close();
    await pool.end();
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const health = await fetch(
    "http://127.0.0.1:" + server.address().port + "/api/health",
  );
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(health.headers.has("set-cookie"), false);
  assert.deepEqual(await health.json(), { ok: true });
  const setup = async () =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/setup", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-cq3d": "1",
        "x-local-setup": "allowed",
        origin: "http://localhost:5174",
      },
      body: JSON.stringify({ login: "owner", password }),
    });
  assert.equal((await setup()).status, 200);
  assert.equal((await setup()).status, 400);
  function session(role, target = server) {
    let cookie = "",
      pageKey = "";
    return async (op, body = {}, expected = 200, omitPage = false) => {
      if (op.startsWith("/api/ad-images/")) {
        const image = await fetch(
          "http://127.0.0.1:" + target.address().port + op,
          { headers: { cookie } },
        );
        assert.equal(image.status, expected);
        return image;
      }
      const res = await fetch(
        "http://127.0.0.1:" + target.address().port + "/api/" + op,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-cq3d": "1",
            cookie,
            ...(!omitPage && pageKey ? { "x-cq3d-page": pageKey } : {}),
            ...(target === server
              ? { origin: "http://localhost:5174", "x-local-setup": "allowed" }
              : { origin: "https://admin.example" }),
          },
          body: JSON.stringify({ role, ...body }),
        },
      );
      const data = await res.json();
      if (role === "operator" && res.ok && op === "login") {
        const header = res.headers.get("set-cookie");
        assert.match(header, /HttpOnly/);
        assert.doesNotMatch(header, /Max-Age|Expires/i);
        assert.ok(data.pageKey && !data.remainingSeconds);
        pageKey = data.pageKey;
      }
      if (role === "member" && res.ok && ["register", "login"].includes(op)) {
        const header = res.headers.get("set-cookie");
        assert.match(header, /HttpOnly/);
        assert.doesNotMatch(header, /Max-Age|Expires/i);
        assert.equal(data.remainingSeconds, null);
      }
      if (role === "agent" && res.ok && op === "login")
        assert.match(res.headers.get("set-cookie"), /Max-Age=43200;/);
      if (op === "session") assert.equal(res.headers.has("set-cookie"), false);
      assert.equal(res.status, expected, op + " " + (data.error || ""));
      if (res.headers.has("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      return data;
    };
  }
  const auth = async (call, op, login, invite, expected = 200) =>
    call(
      op,
      {
        login,
        invite,
        password,
        challenge: (await call("captcha")).id,
        captcha: answer,
      },
      expected,
    );
  const admin = session("operator"),
    alice = session("agent"),
    bob = session("agent"),
    member = session("member"),
    other = session("member");
  await admin("monitor", {}, 401);
  await admin("lotteryStatus", {}, 401);
  await admin("restartLottery", {}, 401);
  await admin("editDrawApis", { game: "pc28" }, 401);
  await admin("agents", {}, 401);
  await auth(admin, "login", "owner");
  assert.equal((await admin("rooms")).rooms.length, 5);
  const { service } = await admin("lotteryStatus");
  assert.ok(service.online);
  await admin("lotteryStatus", { page: -1 }, 400);
  await admin("restartLottery", { instance: "stale" }, 409);
  const target = { instance: service.instance };
  assert.equal((await admin("restartLottery", target)).accepted, true);
  await admin("restartLottery", target, 409);
  await worker.tick();
  await worker.close();
  assert.equal(worker.restart, true);
  assert.equal((await admin("lotteryStatus")).service.online, false);
  worker = await startLottery(pool, () => now);
  const resumed = (await admin("lotteryStatus")).service;
  assert.ok(
    resumed.online && !resumed.pending && resumed.instance !== service.instance,
  );
  await admin("restartLottery", target, 409);
  const [[audit]] = await pool.query(
    "SELECT COUNT(*) n FROM audit_events WHERE action_code='请求重启'",
  );
  assert.equal(Number(audit.n), 1);
  await admin("roomTest", { game: "unknown", enabled: true }, 400);
  await admin("roomTest", { game: "pc28", enabled: "false" }, 400);
  const enabled = await admin("roomTest", { game: "pc28", enabled: true });
  assert.deepEqual(
    enabled.rooms.filter((r) => r.enabled).map((r) => r.game),
    ["pc28"],
  );
  now += 91000;
  assert.equal(
    (await admin("rooms")).rooms.find((r) => r.game === "pc28").period,
    null,
  );
  await admin("roomTest", { game: "pc28", enabled: false });
  assert.ok((await admin("rooms")).rooms.every((r) => !r.enabled));
  await t.test(
    "生产管理端无需本机初始化头，登录后可按房间开关测试",
    async () => {
      process.env.NODE_ENV = "production";
      const prod = createHttpServer(
        pool,
        () => ({ text: answer, data: "test" }),
        () => now,
        createRoomFixture(pool, () => now),
      ).listen(0, "127.0.0.1");
      try {
        await new Promise((resolve) => prod.once("listening", resolve));
        const operator = session("operator", prod);
        await operator("rooms", {}, 401);
        await operator("roomTest", { game: "pc28", enabled: true }, 401);
        await auth(operator, "login", "owner");
        await operator("rooms", {}, 401, true);
        assert.ok((await operator("rooms")).rooms.every((r) => !r.enabled));
        for (const enabled of [true, false]) {
          const result = await operator("roomTest", { game: "pc28", enabled });
          assert.equal(
            result.rooms.find((r) => r.game === "pc28").enabled,
            enabled,
          );
        }
        await operator("logout");
      } finally {
        process.env.NODE_ENV = "development";
        prod.close();
      }
    },
  );
  // 新标签页仅有共享 Cookie 时不能恢复登录，心跳可以在无操作时延长回收期限。
  assert.equal((await admin("session", {}, 200, true)).login, "");
  await admin("agents", {}, 401, true);
  assert.equal((await admin("session")).login, "owner");
  await pool.query(
    "UPDATE auth_sessions SET expires_at=UTC_TIMESTAMP()+INTERVAL 30 SECOND WHERE operator_id IS NOT NULL",
  );
  await admin("monitor");
  await admin("lotteryStatus");
  await admin("agents");
  await admin("activity");
  const [[lease]] = await pool.query(
    "SELECT TIMESTAMPDIFF(HOUR,UTC_TIMESTAMP(),expires_at) hoursLeft FROM auth_sessions WHERE operator_id IS NOT NULL",
  );
  assert.ok(lease.hoursLeft > 24);
  await pool.query("UPDATE operators SET enabled=0 WHERE id=1");
  await admin("activity", {}, 401);
  await pool.query("UPDATE operators SET enabled=1 WHERE id=1");
  await pool.query(
    "UPDATE auth_sessions SET expires_at=UTC_TIMESTAMP() WHERE operator_id IS NOT NULL",
  );
  await admin("activity", {}, 401);
  await admin("agents", {}, 401);
  assert.equal((await admin("session")).login, "");
  await auth(admin, "login", "owner");
  await admin("logout");
  await admin("activity", {}, 401);
  await auth(admin, "login", "owner");
  await admin("create", { login: "partnerA", rate: 250, password });
  await admin("create", { login: "partnerB", rate: 500, password });
  await pool.query(
    "UPDATE agents SET created_at=NOW()-INTERVAL 7 DAY WHERE login='partnerA'",
  );
  const {
    agents: [b, a],
  } = await admin("agents");
  assert.deepEqual([a.ageDays, b.ageDays], [7, 0]);
  assert.equal(a.code, "100000");
  await admin("create", { login: a.login, rate: 250, password }, 409);
  const [[sequence]] = await pool.query(
    "SELECT last_code FROM agent_invite_sequence",
  );
  assert.equal(sequence.last_code, Number(b.code));
  await Promise.all(
    ["partnerC", "partnerD", "partnerE"].map((login) =>
      admin("create", { login, rate: 100, password }),
    ),
  );
  const codes = (await admin("agents")).agents
    .reverse()
    .map((agent) => agent.code);
  assert.equal(codes.length, 5);
  for (const [i, code] of codes.entries()) {
    assert.match(code, /^[1-9][0-9]{5}$/);
    if (i) {
      const step = Number(code) - Number(codes[i - 1]);
      assert.ok(step >= 1 && step <= 100);
    }
  }
  await pool.query(
    "UPDATE agent_invite_sequence SET last_code=999998 WHERE singleton=1",
  );
  await admin("create", { login: "partnerF", rate: 100, password });
  assert.equal((await admin("agents")).agents[0].code, "999999");
  await admin("create", { login: "partnerG", rate: 100, password }, 409);
  await auth(alice, "login", a.login);
  await auth(bob, "login", b.login);
  await auth(member, "register", "user1", "invalid", 400);
  await auth(member, "register", "user1", "100000123456", 400);
  await auth(member, "register", "user1", a.code);
  assert.equal((await member("session")).remainingSeconds, null);
  const [[browserSession]] = await pool.query(
    "SELECT expires_at FROM auth_sessions WHERE member_id IS NOT NULL",
  );
  assert.equal(browserSession.expires_at, null);
  await pool.query(
    "UPDATE auth_sessions SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE member_id IS NOT NULL",
  );
  await member("account", {}, 401);
  await auth(member, "login", "user1");
  await auth(other, "register", "user2");
  await auth(other, "register", "user1", b.code, 409);
  await member("report", {}, 403);
  await alice("agents", {}, 403);
  assert.equal((await alice("report")).users.length, 1);
  assert.equal((await bob("report", { agentId: a.id })).users.length, 0);
  assert.ok((await admin("pcBook")).some((v) => v.label === "和值17"));
  assert.deepEqual(await member("pcBook"), []);
  const threeBook = await admin("pcBook", { game: "fc3d" });
  assert.equal(threeBook.length, 74);
  const rule = {
    game: "fc3d",
    label: "跨度 0",
    odds: 70,
    minimum: 1,
    maximum: 500,
    enabled: false,
  };
  await admin("setPcRule", rule);
  assert.equal((await member("pcBook", { game: "fc3d" })).length, 73);
  assert.equal((await member("pcBook", { game: "ca3d" })).length, 74);
  await admin("setPcRule", {
    ...rule,
    enabled: true,
    odds: 71,
    maximum: 100000,
  });
  // 在隔离库验证启停范围、权限和过期确认，复原后继续核对原始赔率及限额。
  const stop = { game: "fc3d", enabled: false, expectedCount: 74 };
  await member("setRuleStatus", stop, 403);
  await alice("setRuleStatus", stop, 403);
  for (const patch of [
    { game: "unknown" },
    { enabled: "false" },
    { expectedCount: 0 },
  ]) {
    await admin("setRuleStatus", { ...stop, ...patch }, 400);
  }
  await admin("setRuleStatus", { ...stop, expectedCount: 73 }, 409);
  assert.equal((await admin("setRuleStatus", stop)).count, 74);
  assert.deepEqual(await member("pcBook", { game: "fc3d" }), []);
  assert.equal((await member("pcBook", { game: "pl3" })).length, 74);
  await admin("setRuleStatus", stop, 409);
  assert.equal(
    (await admin("setRuleStatus", { ...stop, game: "all", expectedCount: 222 }))
      .count,
    222,
  );
  assert.equal(
    (
      await admin("setRuleStatus", {
        game: "all",
        enabled: true,
        expectedCount: 296,
      })
    ).count,
    296,
  );
  assert.deepEqual(await admin("pcBook", { game: "fc3d" }), threeBook);
  await member("parameters", {}, 403);
  await alice("parameters", {}, 403);
  await member("saveParameter", {}, 403);
  assert.equal((await admin("parameters")).length, 10);
  await member("setRuleLimits", { game: "all", minimum: 2 }, 403);
  await alice("setRuleLimits", { game: "all", minimum: 2 }, 403);
  for (const invalid of [
    { game: "all" },
    { minimum: 2 },
    { game: "all", minimum: 0 },
    { game: "all", maximum: 2.001 },
    { game: "fc3d", minimum: 9, maximum: 8 },
  ]) {
    await admin("setRuleLimits", invalid, 400);
  }
  const bulk = await admin("setRuleLimits", {
    game: "all",
    minimum: 2.5,
    maximum: 90,
  });
  assert.equal(bulk.count, 296);
  const byGame = await admin("setRuleLimits", { game: "fc3d", maximum: 30 });
  assert.equal(byGame.count, 74);
  await admin("setRuleLimits", { game: "all", minimum: 50 }, 400);
  for (const game of ["fc3d", "pl3", "ca3d", "bingo"]) {
    const book = await admin("pcBook", { game });
    assert(
      book.every(
        (v) =>
          Number(v.minimum) === 2.5 &&
          Number(v.maximum) === (game === "fc3d" ? 30 : 90),
      ),
    );
    assert.deepEqual(
      book.map((v) => [v.odds, v.enabled]),
      threeBook.map((v) => [v.odds, v.enabled]),
    );
  }
  await admin("setRuleLimits", { game: "all", minimum: 1, maximum: 100000 });
  const changeParam = async (key, value, status = 200) =>
    admin(
      "saveParameter",
      { ...(await admin("parameters", { key })), value },
      status,
    );
  const large = {
    key: "test.text",
    name: "长文本",
    tag: "测试",
    value: "  多行😀\n".repeat(110000),
    remark: "测试",
    revision: 0,
  };
  await admin("saveParameter", large);
  await admin("saveParameter", large, 409);
  const detail = await admin("parameters", { key: large.key });
  assert.equal(detail.value, large.value);
  const preview = (await admin("parameters")).find((r) => r.key === large.key);
  assert.ok(preview.preview.length < 120 && !("value" in preview));
  await admin("saveParameter", { ...detail, value: "new" });
  await admin("saveParameter", { ...detail, value: "stale" }, 409);
  await changeParam("platform.serviceUrl", "javascript:alert(1)", 400);
  await changeParam("platform.name", "会员平台");
  for (const role of ["member", "agent"]) {
    const guest = await session(role)("session");
    assert.equal(guest.login, "");
    assert.equal(guest.platformName, "会员平台");
  }
  assert.deepEqual((await member("account")).branding, {
    name: "会员平台",
    line: "主线路",
    serviceUrl: "",
  });
  await changeParam("bet.min", "0.5", 400);
  for (const value of ["-1", "0", "10.123", "NaN"])
    await changeParam("bet.round", value, 400);
  await changeParam("bet.round", "100.50");
  await changeParam("bet.round", "");
  await changeParam("withdraw.min", "10");
  await changeParam("withdraw.max", "9", 400);
  await changeParam("withdraw.daily", "100.01");
  await member("setPcRule", {}, 403);
  await alice("setPcRule", {}, 403);
  await alice("pcBook", {}, 403);
  await alice("submit", {}, 403);
  const first = await member("account");
  assert.equal(first.balance, 0);
  assert.deepEqual(first.ledger, []);
  assert.deepEqual(first.draws, []);
  await member("monitor", {}, 403);
  await alice("monitor", {}, 403);
  await member("operations", {}, 403);
  await member("roomTest", { game: "pc28", enabled: true }, 403);
  await alice("rooms", {}, 403);
  await pool.query(
    "INSERT INTO demo_orders(member_id,request_id,line_no,game,period,content,tag,source,cents,room_label,accepted_ms) SELECT id,UUID(),0,'福彩3D','1','legacy','','selection',1200,'legacy',2000 FROM members WHERE login='user1'",
  );
  for (const op of ["cancel", "submit", "settle", "task"])
    await member(op, { account: "user1" }, 403);
  // 固定注册日期，覆盖北京时间跨日及注册当天。
  await pool.query(
    "UPDATE members SET created_at=UTC_TIMESTAMP()-INTERVAL IF(login='user1',7,0) DAY WHERE login IN ('user1','user2')",
  );
  const overview = await admin("operations");
  assert.deepEqual(
    Object.fromEntries(overview.members.map((m) => [m.member, m.ageDays])),
    { user1: 7, user2: 0 },
  );
  assert.equal(overview.orders.length, 0);
  assert.equal(overview.members.length, 2);
  assert.deepEqual(overview.noticeCategories, { home: "首页公告", ad: "广告" });
  assert.deepEqual(
    Object.fromEntries(overview.members.map((m) => [m.member, m.agentLogin])),
    { user1: a.login, user2: null },
  );
  assert.equal(overview.games.length, 5);
  const pc = overview.games.find((g) => g.id === "pc28");
  assert.ok(
    overview.games.every(
      (g) => g.calculationRules === "" && g.bettingRules === "",
    ),
  );
  for (const g of overview.games) {
    const id = { pc28: 130, ca3d: 130, bingo: 136, fc3d: 21, pl3: 25 }[g.id];
    assert.ok(
      g.latestDrawApi.includes("t=" + id + "&limit=5&nexttime=1&p=json"),
    );
    assert.ok(
      g.datedDrawApi.endsWith("t=" + id + "&nexttime=1&p=json&date={date}"),
    );
  }
  await member("drawPreview", {}, 403);
  await alice("drawPreview", {}, 403);
  await admin("drawPreview", { game: "pc28", mode: "date", date: "bad" }, 400);
  await admin("configure", {
    section: "games",
    row: {
      ...pc,
      latestDrawApi: "https://example.org/test",
      datedDrawApi: "http://example.org/history/{date}.xml",
    },
  });
  const masked = (await admin("operations")).games.find((g) => g.id === "pc28");
  assert.equal(masked.latestDrawApi, "已加密保存");
  await admin("configure", { section: "games", row: masked });
  const [[stored]] = await pool.query(
    "SELECT latest_draw_api,dated_draw_api FROM games WHERE game='pc28'",
  );
  assert.equal(
    openApi("pc28", "latest", stored.latest_draw_api),
    "https://example.org/test",
  );
  assert.equal(
    openApi("pc28", "date", stored.dated_draw_api),
    "http://example.org/history/{date}.xml",
  );
  await member("editDrawApis", { game: "pc28" }, 403);
  await alice("editDrawApis", { game: "pc28" }, 403);
  await admin("editDrawApis", { game: "unknown" }, 404);
  const edit = () => admin("editDrawApis", { game: "pc28" });
  const original = await edit();
  assert.deepEqual(original, {
    latestDrawApi: "https://example.org/test",
    datedDrawApi: "http://example.org/history/{date}.xml",
  });
  const changedApi = "https://example.org/api?q=a%2Bb&tag=1&tag=2";
  await admin("configure", {
    section: "games",
    row: { ...masked, ...original, latestDrawApi: changedApi },
  });
  assert.deepEqual(await edit(), { ...original, latestDrawApi: changedApi });
  await admin("configure", {
    section: "games",
    row: { ...masked, datedDrawApi: "" },
  });
  assert.deepEqual(await edit(), {
    latestDrawApi: changedApi,
    datedDrawApi: "",
  });
  const setupCycle = {
    ...pc,
    status: "启用",
    cycleSeconds: 60,
    seconds: 10,
    schedule: { mode: "custom", zone: "UTC", start: "00:00", end: "23:59" },
  };
  await admin(
    "configure",
    { section: "games", row: { ...setupCycle, cycleSeconds: 14 } },
    400,
  );
  await admin("configure", { section: "games", row: setupCycle });
  assert.ok((await member("session")).enabledGames.includes(pc.game));
  assert.equal(
    (await member("account")).games.find((g) => g.title === pc.game).enabled,
    1,
  );
  await worker.tick();
  const running = (await admin("cycles")).cycles.pc28;
  assert.equal(running.state, "open");
  assert.match(running.period, /^S/);
  const lobby = await member("session");
  assert.equal(lobby.now, now);
  assert.deepEqual(
    lobby.drawTimes.find((g) => g.title === pc.game),
    {
      title: pc.game,
      draw: running.draw,
      phase: running.phase,
    },
  );
  const dashboard = await admin("monitor");
  assert.equal(dashboard.games.length, 5);
  const monitored = dashboard.games.find((g) => g.game === "pc28");
  assert.equal(monitored.period, running.period);
  assert.equal(monitored.heartbeat, now);
  assert.equal(monitored.amount, 0);
  assert.deepEqual(monitored.alerts, []);
  await admin("configure", {
    section: "games",
    row: { ...setupCycle, status: "停用" },
  });
  await worker.tick();
  assert.equal((await admin("cycles")).cycles.pc28.phase, "已停用");
  const disabledLobby = await member("session");
  assert.ok(!disabledLobby.enabledGames.includes(pc.game));
  assert.ok(!disabledLobby.drawTimes.some((g) => g.title === pc.game));
  assert.equal(
    (await member("account")).games.find((g) => g.title === pc.game).enabled,
    0,
  );
  const gameRow = overview.games.find((g) => g.id === "fc3d");
  await admin(
    "configure",
    {
      section: "games",
      row: { ...gameRow, officialDrawUrl: "javascript:alert(1)" },
    },
    400,
  );
  await admin("configure", {
    section: "games",
    row: { ...gameRow, officialDrawUrl: "https://example.org/result" },
  });
  assert.equal(
    (await member("account")).games.find((g) => g.title === "福彩3D").url,
    "https://example.org/result",
  );
  await admin("configure", {
    section: "notices",
    row: { title: "draft", body: "body" },
  });
  const calculationRules = "第一步\n第二步";
  const bettingRules = "投注说明";
  const saveRules = (values, status = 200) =>
    admin(
      "configure",
      {
        section: "games",
        row: { ...gameRow, ...values },
      },
      status,
    );
  await saveRules({ calculationRules, bettingRules });
  const currentGame = async () =>
    (await admin("operations")).games.find((g) => g.id === "fc3d");
  assert.equal((await currentGame()).calculationRules, calculationRules);
  const visible = (await member("account")).games;
  assert.ok(
    visible.every((g) => !("latestDrawApi" in g) && !("datedDrawApi" in g)),
  );
  assert.equal(
    visible.find((g) => g.title === gameRow.game).bettingRules,
    bettingRules,
  );
  assert.ok(
    visible
      .filter((g) => g.title !== gameRow.game)
      .every((g) => !g.calculationRules && !g.bettingRules),
  );
  await saveRules({ calculationRules: "字".repeat(5001) }, 400);
  await saveRules({ bettingRules: [] }, 400);
  await saveRules({ calculationRules: undefined, bettingRules: " " });
  const cleared = await currentGame();
  assert.equal(cleared.calculationRules, calculationRules);
  assert.equal(cleared.bettingRules, "");
  const prefix = "<!--cq3d:rich-->";
  const rich =
    prefix +
    '<h3 style="text-align: center;">标题</h3><p style="text-align: right;"><strong><span style="color: rgb(255, 0, 0); font-size: 24px;">投注</span></strong></p><ol><li><p style="text-align: justify;">说明</p></li></ol>';
  const editDescription = (bettingRules, status = 200) =>
    admin("saveGameRules", { game: gameRow.id, bettingRules }, status);
  await editDescription(rich);
  assert.deepEqual(await currentGame(), { ...cleared, bettingRules: rich });
  assert.equal(
    (await member("account")).games.find((g) => g.title === gameRow.game)
      .bettingRules,
    rich,
  );
  for (const invalid of [
    '<img src="x">',
    '<p onclick="alert()">a</p>',
    '<span style="color: #123456; background: url(x)">a</span>',
    '<span style="font-size: 99px;">a</span>',
    '<span style="color: rgb(500, 0, 0)">a</span>',
    '<p style="color: #123456">a</p>',
    '<p style="text-align: center; position: fixed">a</p>',
    '<h3 style="text-align: inherit">a</h3>',
    "<script>1</script>",
    "<p>" + "字".repeat(5001) + "</p>",
  ]) {
    await editDescription(prefix + invalid, 400);
  }
  assert.equal((await currentGame()).bettingRules, rich);
  await editDescription(prefix + "<p><br></p>");
  assert.deepEqual(await currentGame(), cleared);
  const notice = (await admin("operations")).notices[0];
  assert.equal(notice.category, "home");
  await admin("configure", {
    section: "notices",
    row: { ...notice, status: "已发布" },
  });
  assert.equal((await member("account")).notices[0].title, "draft");
  const [published] = (await admin("operations")).notices;
  await admin("configure", {
    section: "notices",
    row: { ...published, title: "updated", body: "updated body" },
  });
  assert.deepEqual((await admin("operations")).notices, [
    { ...published, title: "updated", body: "updated body" },
  ]);
  assert.equal((await member("account")).notices[0].body, "updated body");
  const updateNotice = (body, status = 200) =>
    admin(
      "configure",
      { section: "notices", row: { ...published, body } },
      status,
    );
  await updateNotice(prefix + "<p>" + "字".repeat(16000) + "</p>");
  await updateNotice(rich);
  for (const html of [
    "<p><br></p>",
    "<p>" + "字".repeat(16001) + "</p>",
    "<p>" + "&amp;".repeat(15000) + "</p>",
    "<p onclick='bad()'>内容</p>",
    "<img src='x'>",
    "<script>1</script>",
  ])
    await updateNotice(prefix + html, 400);
  assert.equal((await member("account")).notices[0].body, rich);
  await admin("configure", {
    section: "notices",
    row: { ...notice, status: "草稿" },
  });
  assert.deepEqual((await member("account")).notices, []);
  // 奖励单独分页，草稿、撤回和首页公告不得混入。
  await alice("rewards", {}, 403);
  await member("rewards", { page: 0 }, 400);
  await member("rewards", { page: 1.5 }, 400);
  const saveNotice = (row, status = 200) =>
    admin("configure", { section: "notices", row }, status);
  await saveNotice({ category: "invalid", title: "test", body: "test" }, 400);
  await saveNotice({ category: "ad", title: "ad", body: rich });
  const [ad] = (await admin("operations")).notices;
  assert.equal(ad.category, "ad");
  assert.deepEqual(await member("rewards"), { page: 1, total: 0, item: null });
  await saveNotice({ ...ad, status: "已发布" });
  await saveNotice({
    ...ad,
    category: undefined,
    status: "已发布",
    title: "updated ad",
  });
  assert.deepEqual((await member("account")).notices, []);
  const [publishedAd] = (await admin("operations")).notices;
  assert.equal(publishedAd.category, "ad");
  assert.equal(publishedAd.status, "已发布");
  assert.deepEqual(await member("rewards"), {
    page: 1,
    total: 1,
    item: { id: ad.id, title: "updated ad", body: rich },
  });
  await saveNotice({ ...publishedAd, category: "home" });
  assert.equal((await member("rewards")).total, 0);
  assert.equal((await member("account")).notices[0].body, rich);
  await saveNotice(publishedAd);
  await saveNotice({ category: "ad", title: "newer", body: "new body" });
  const [secondAd] = (await admin("operations")).notices;
  await saveNotice({ ...secondAd, status: "已发布" });
  const rewards = await member("rewards");
  assert.equal(rewards.total, 2);
  assert.equal(rewards.item.title, "newer");
  assert.equal((await member("rewards", { page: 2 })).item.id, ad.id);
  await saveNotice(secondAd);
  assert.equal((await member("rewards", { page: 2 })).page, 1);
  assert.deepEqual((await member("account")).notices, []);
  // 草稿图片受管理会话保护，会员只能查看已发布广告引用的图片。
  const image = (
    await sharp({
      create: { width: 6, height: 8, channels: 3, background: "red" },
    })
      .png()
      .toBuffer()
  ).toString("base64");
  await member("uploadAdImage", { image }, 403);
  await admin("uploadAdImage", { image }, 403, true);
  await admin(
    "uploadAdImage",
    { image: Buffer.from("<svg/>").toString("base64") },
    400,
  );
  await admin(
    "uploadAdImage",
    { image: Buffer.from([255, 216, 255]).toString("base64") },
    400,
  );
  const { src } = await admin("uploadAdImage", { image });
  assert.deepEqual(await admin("uploadAdImage", { image }), { src });
  const imageId = src.split("/").pop().split(".")[0];
  const imagePreview = await admin("previewAdImage", { id: imageId });
  await member("previewAdImage", { id: imageId }, 403);
  const imageBody = prefix + '<p><img src="' + src + '"></p>';
  await saveNotice({ ...secondAd, body: imageBody });
  await member(src, {}, 404);
  for (const body of [
    prefix + '<img src="https://example.org/file.png">',
    prefix + '<img src="' + src + '" onload="bad()">',
    prefix + '<img src="/api/ad-images/' + "0".repeat(64) + '.webp">',
  ])
    await saveNotice({ ...secondAd, body }, 400);
  await saveNotice({ ...secondAd, body: imageBody, category: "home" }, 400);
  await editDescription(imageBody, 400);
  await saveNotice({ ...secondAd, body: imageBody, status: "已发布" });
  assert.equal((await member("rewards")).item.body, imageBody);
  const uploaded = await member(src);
  assert.equal(uploaded.headers.get("content-type"), "image/webp");
  const dataImage = Buffer.from(await uploaded.arrayBuffer());
  assert.equal(dataImage.toString("base64"), imagePreview.image);
  assert.equal((await sharp(dataImage).metadata()).format, "webp");
  await saveNotice({ ...secondAd, body: imageBody });
  await member(src, {}, 404);
  const memberLimit = { member: "user1", previous: null, value: "2500.50" };
  const storedLimit = async () =>
    (await admin("operations")).members.find((m) => m.member === "user1")
      .roundLimit;
  assert.equal(await storedLimit(), null);
  await member("setMemberRoundLimit", memberLimit, 403);
  await alice("setMemberRoundLimit", memberLimit, 403);
  for (const value of [null, 0, "0", "-1", "1.111", "1e4", "10000000000000"])
    await admin("setMemberRoundLimit", { ...memberLimit, value }, 400);
  await admin("setMemberRoundLimit", memberLimit);
  assert.equal(await storedLimit(), "2500.50");
  await admin("setMemberRoundLimit", memberLimit, 409);
  await admin("setMemberRoundLimit", {
    ...memberLimit,
    previous: "2500.50",
    value: "",
  });
  assert.equal(await storedLimit(), null);
  const adjustment = {
    member: "user1",
    revision: overview.members.find((m) => m.member === "user1").revision,
    delta: "150",
    reason: "核对余额",
  };
  await member("adjustBalance", adjustment, 403);
  await alice("adjustBalance", adjustment, 403);
  for (const delta of [
    "0",
    "-0",
    "-1",
    "2.999",
    "-2.00",
    "1.0",
    "1e5",
    null,
    undefined,
  ])
    await admin("adjustBalance", { ...adjustment, delta }, 400);
  await admin("adjustBalance", { ...adjustment, reason: " " }, 400);
  await admin(
    "adjustBalance",
    { member: "user1", revision: "0", balance: "500", reason: "旧接口" },
    400,
  );
  // 历史余额带小数时，整数调账必须保留尾数。
  await pool.query(
    "INSERT INTO wallets(member_id,balance) SELECT id,0.45 FROM members WHERE login='user1'",
  );
  await admin("adjustBalance", adjustment);
  await admin(
    "adjustBalance",
    { ...adjustment, revision: "1", delta: "-151" },
    400,
  );
  await admin("adjustBalance", adjustment, 409);
  await admin("adjustBalance", {
    ...adjustment,
    revision: "1",
    delta: "-27",
  });
  // 利用不存在的管理员触发最后一步外键失败，钱包和流水必须一起回滚。
  await assert.rejects(
    adjustBalance(pool, 0, { ...adjustment, revision: "2" }),
    { code: "ER_NO_REFERENCED_ROW_2" },
  );
  const changed = await admin("operations");
  assert.equal(changed.ledger.length, 2);
  assert.deepEqual(
    changed.ledger.map((l) => [l.priorBalance, l.change, l.balance]),
    [
      [150.45, -27, 123.45],
      [0.45, 150, 150.45],
    ],
  );
  assert.equal(changed.ledger[0].reason, adjustment.reason);
  assert.ok(changed.ledger[0].operator);
  assert.equal(changed.logs[0].target, "user1");
  assert.equal(changed.members.find((m) => m.member === "user1").revision, "2");
  const own = (await member("account")).ledger;
  assert.equal(own.length, 2);
  assert.ok(!("operator" in own[0]) && !("reason" in own[0]));
  assert.deepEqual((await other("account")).ledger, []);
  assert.equal((await member("account")).balance, 123.45);
  assert.equal((await other("account")).balance, 0);
  assert.equal(Number((await alice("report")).users[0].spent), 0);
  assert.deepEqual((await alice("report")).entries, []);
  // 新增记录与更新分开，禁止重名、覆盖内置彩种或绕过校验直接上架。
  const custom = {
    section: "games",
    create: true,
    row: {
      game: "  测试彩种  ",
      status: "启用",
      cycleSeconds: 180,
      seconds: 30,
      schedule: { mode: "pending" },
      latestDrawApi: "https://example.org/latest",
      datedDrawApi: "",
    },
  };
  await member("configure", custom, 403);
  await alice("configure", custom, 403);
  for (const bad of [
    { game: " " },
    { id: "fc3d" },
    { cycleSeconds: 15 },
    { collection: { digits: 17 } },
    { collection: { breakStart: "09:00" } },
    { collection: { numbering: "date3" } },
    {
      latestDrawApi: "https://api1.byw.bet/api?p=json&t=777&token=fixture",
      datedDrawApi:
        "https://api1.byw.bet/api?p=json&t=778&token=fixture&date={date}",
    },
    { schedule: { mode: "reference" } },
  ]) {
    await admin(
      "configure",
      { ...custom, row: { ...custom.row, ...bad } },
      400,
    );
  }
  await admin("configure", custom);
  await admin("configure", custom, 409);
  const added = (await admin("operations")).games.find(
    (g) => g.game === "测试彩种",
  );
  assert.match(added.id, /^g[a-f0-9]{14}$/);
  assert.equal(added.status, "停用");
  await admin("configure", {
    ...custom,
    row: { ...custom.row, game: "重庆时时彩" },
  });
  const five = (await admin("operations")).games.find(
    (g) => g.game === "重庆时时彩",
  );
  assert.equal(five.collection.digits, 5);
  assert.equal(five.collection.numbering, "date3");
  assert.equal(five.collection.breakEnd, "07:10");
  assert.equal(five.cycleSeconds, 1200);
  assert.equal(five.schedule.mode, "reference");
  assert.equal(five.status, "停用");
  const initialBook = await admin("pcBook", { game: five.id });
  assert.equal(initialBook.length, 115);
  assert(initialBook.every((v) => !v.enabled && Number(v.odds) > 0));
  assert.equal(
    initialBook.find((v) => v.label === "梭哈 顺子").odds,
    "60.0000",
  );
  const fivePreview = await member("pcBook", {
    game: five.id,
    withBudget: true,
  });
  assert.deepEqual(fivePreview.rates, []);
  assert.deepEqual(
    fivePreview.catalog.map((v) => v.displayOdds),
    initialBook.map((v) => v.odds),
  );
  assert(fivePreview.catalog.every((v) => !v.odds));
  assert.equal(added.schedule.mode, "pending");
  assert.equal(
    (await admin("editDrawApis", { game: added.id })).latestDrawApi,
    custom.row.latestDrawApi,
  );
  await admin("configure", {
    section: "games",
    row: {
      ...added,
      cycleSeconds: 300,
      schedule: {
        mode: "custom",
        zone: "Asia/Shanghai",
        start: "08:00",
        end: "23:30",
      },
    },
  });
  assert.equal(
    (await admin("operations")).games.find((g) => g.id === added.id)
      .cycleSeconds,
    300,
  );
  await admin("update", { id: a.id, rate: 500, enabled: false });
  await alice("report", {}, 401);
  await auth(other, "register", "user3", a.code, 400);
  await member("logout");
  await member("account", {}, 401);
  await auth(member, "login", "user1");
  assert.equal((await member("account")).orders.length, 0);

  // 会员设置、任务和聊天使用独立账号验证，避免改动开发库。
  const owner = { account: "user1" };
  const prefs = {
    presets: [12, 20],
    gameOrder: [
      "加拿大PC28",
      "加拿大28(3D)",
      "宾果28(3D)",
      "福彩3D",
      "体彩排列3",
    ],
    rebate: 1,
    rebates: { "福彩3D:两面": 1 },
  };
  await member("preferences", { ...owner, ...prefs, rebate: 99 }, 400);
  await member("preferences", { ...owner, ...prefs });
  // 升级前客户端只提交五个彩种，服务端应保留原排序并追加五球房间。
  prefs.gameOrder.push("重庆时时彩");
  assert.deepEqual((await member("account")).preferences, prefs);
  await other("avatar", { ...owner, avatar: 0 }, 409);
  for (const avatar of [-1, 48, 1.5, "1", null])
    await member("avatar", { ...owner, avatar }, 400);
  await member("avatar", { ...owner, avatar: 47 });
  assert.deepEqual((await member("account")).preferences, prefs);
  await member("preferences", { ...owner, ...prefs });
  assert.equal((await member("account")).avatar, 47);
  await other("preferences", { ...owner, ...prefs }, 409);
  assert.equal((await other("account")).preferences, null);
  await pool.query(
    "INSERT INTO announcements(title,body,author_id,published_at) SELECT 'public','test',id,UTC_TIMESTAMP() FROM operators",
  );
  await pool.query(
    "INSERT INTO announcements(title,body,author_id) SELECT 'draft','test',id FROM operators",
  );
  assert.deepEqual(
    (await member("account")).notices.map((n) => n.title),
    ["public"],
  );
  // 只有受理成功的明细可见，备注、撤单、旧发言和重复请求均不进入群动态。
  const chat = { ...owner, game: "福彩3D" };
  await member("speak", { ...chat, text: "test" }, 403);
  await member("contacts", { ...owner, action: "list" }, 403);
  await member("room", { ...chat, text: "test" }, 400);
  const empty = await member("room", chat);
  assert.equal(empty.period, null);
  assert.deepEqual(empty.messages, []);
  await pool.query(
    "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES('fc3d','002',UTC_TIMESTAMP()-INTERVAL 3 HOUR,UTC_TIMESTAMP()-INTERVAL 2 HOUR,UTC_TIMESTAMP()-INTERVAL 1 HOUR,'drawn')",
  );
  await pool.query(
    "INSERT INTO draw_results(game,period,digits,source_code,published_at) VALUES('fc3d','002','012','test',UTC_TIMESTAMP())",
  );
  // 此处夹具使用 MySQL 当前时间，切换到相同时间基准验证 15 天窗口。
  now = Date.now();
  const snapshot = await other("room", { account: "user2", game: chat.game });
  assert.ok(!("members" in snapshot));
  assert.notEqual(snapshot.self, empty.self);
  assert.deepEqual(
    snapshot.messages.map((m) => m.type),
    ["start", "stop", "draw"],
  );
  assert.deepEqual(
    snapshot.messages.filter((m) => m.type === "draw").map((m) => m.nums),
    [[0, 1, 2]],
  );
  assert.equal((await member("account")).draws[0].digits, "012");
  assert.equal(
    (await member("drawHistory", { game: "福彩3D" }))[0].digits,
    "012",
  );
  await member("drawHistory", {}, 400);
  assert.deepEqual(
    (await member("room", { ...owner, game: "加拿大PC28" })).messages,
    [],
  );
  // 逐彩种取最新结果，排除未来、未开奖和过期数据，号码保留前导零。
  for (const [game, period, state, hours] of [
    ["pc28", "3520999", "drawn", 1],
    ["fc3d", "001", "drawn", 24],
    ["fc3d", "003", "drawn", -1],
    ["pl3", "003", "drawn", 2],
    ["pl3", "004", "closed", 1],
    ["bingo", "005", "drawn", 400],
  ]) {
    await pool.query(
      "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES(?,?,UTC_TIMESTAMP()-INTERVAL 3 HOUR,UTC_TIMESTAMP()-INTERVAL 2 HOUR,UTC_TIMESTAMP()-INTERVAL 1 HOUR,?)",
      [game, period, state],
    );
    await pool.query(
      "INSERT INTO draw_results(game,period,digits,source_code,published_at) VALUES(?,?,'098','test',UTC_TIMESTAMP()-INTERVAL ? HOUR)",
      [game, period, hours],
    );
  }
  const latestRows = await member("latestDraws");
  for (const game of ["加拿大PC28", "加拿大28(3D)"]) {
    const latest = latestRows.find((r) => r.game === game);
    assert.equal(latest.period, "3520999");
    assert.equal(latest.digits, "098");
    assert.deepEqual(
      (await member("drawHistory", { game, limit: 50 }))[0],
      latest,
    );
  }
  assert.deepEqual(
    latestRows.filter((d) => d.game === "福彩3D").map((d) => d.digits),
    ["012"],
  );
  assert.deepEqual(
    latestRows.filter((d) => d.game === "体彩排列3").map((d) => d.period),
    ["003"],
  );
  assert.ok(!latestRows.some((d) => d.game === "宾果28(3D)"));
  // 最近 50 期按发布时间倒序截取，完整历史不受移动端限制。
  for (let i = 1; i <= 52; i++) {
    const period = String(1000 - i);
    await pool.query(
      "INSERT INTO periods(game,period,opens_at,closes_at,draw_at,state) VALUES('bingo',?,UTC_TIMESTAMP()-INTERVAL 3 HOUR,UTC_TIMESTAMP()-INTERVAL 2 HOUR,UTC_TIMESTAMP()-INTERVAL ? MINUTE,'drawn')",
      [period, i],
    );
    await pool.query(
      "INSERT INTO draw_results(game,period,digits,source_code,published_at) VALUES('bingo',?,'012','test',UTC_TIMESTAMP()-INTERVAL ? MINUTE)",
      [period, i],
    );
  }
  const historyGame = { game: "宾果28(3D)" };
  const recent = await member("drawHistory", { ...historyGame, limit: 50 });
  assert.deepEqual(
    recent.map((d) => d.period),
    Array.from({ length: 50 }, (_, i) => String(999 - i)),
  );
  assert.equal(recent[0].digits, "012");
  assert.equal((await member("drawHistory", historyGame)).length, 52);
  await member("drawHistory", { ...historyGame, limit: -1 }, 400);
  // 同一账号同时有历史试运行订单和正式订单时，所有查询只返回后者。
  await pool.query(
    "INSERT INTO play_rules(game,play,option_key,odds,enabled) VALUES('fc3d','直选','012',2,1)",
  );
  await pool.query(
    "INSERT INTO order_batches(member_id,request_key,game,period,source) SELECT id,UUID(),'fc3d','002','selection' FROM members WHERE login='user1'",
  );
  await pool.query(
    "INSERT INTO orders(batch_id,game,play,option_key,selection,odds_snapshot,rebate_snapshot,amount,state,prize,finished_at) SELECT id,'fc3d','直选','012',JSON_ARRAY('012'),2,0,15,'settled',30,UTC_TIMESTAMP() FROM order_batches",
  );
  const actual = await member("account");
  assert.deepEqual(
    actual.orders.map((o) => o.amount),
    [15],
  );
  assert.equal(actual.ledger[0].balance, 123.45);
  assert.equal((await other("account")).orders.length, 0);
  assert.deepEqual(
    (await admin("operations")).orders.map((o) => o.status),
    ["已结算"],
  );
  // 充提只能由当前会员申请，审核金额以数据库为准。
  const funds = (kind, amount) => ({
    account: "user1",
    kind,
    amount,
    remark: "线下核对",
    requestKey: randomBytes(16).toString("hex"),
  });
  const deposit = funds("deposit", "10.55");
  await other("requestFunds", deposit, 409);
  await member("reviewFunds", {}, 403);
  for (const amount of ["0", "-1", "1.001", "1e2", 10, "123.46"])
    await member("requestFunds", funds("withdraw", amount), 400);
  const { id } = await member("requestFunds", deposit);
  assert.equal((await member("account")).balance, 123.45);
  assert.deepEqual(
    (await other("fundRequests", { account: "user2" })).items,
    [],
  );
  assert.equal(
    (await admin("fundRequests", { login: "user1", state: "pending" })).items[0]
      .id,
    id,
  );
  const approve = { id, state: "approved", amount: "999" };
  await admin("reviewFunds", approve);
  await admin("reviewFunds", approve, 409);
  assert.equal((await member("account")).balance, 134);
  await member("requestFunds", funds("withdraw", "9.99"), 400);
  const withdrawal = funds("withdraw", "100.01");
  const [one, two] = await Promise.all([
    member("requestFunds", withdrawal),
    member("requestFunds", withdrawal),
  ]);
  assert.equal(one.id, two.id);
  await member("requestFunds", { ...withdrawal, amount: "1" }, 409);
  const held = await member("account");
  assert.equal(held.balance, 33.99);
  assert.equal(held.frozen, 100.01);
  await member("requestFunds", funds("withdraw", "34"), 400);
  await member("requestFunds", funds("withdraw", "10"), 400);
  await admin("reviewFunds", { ...one, state: "rejected" }, 400);
  await admin("reviewFunds", { ...one, state: "rejected", note: "请复核" });
  assert.equal((await member("account")).balance, 134);
  const paid = await member("requestFunds", funds("withdraw", "10.55"));
  // 审核员外键失败时应回滚冻结核销，两个并发审批也只能成功一次。
  await assert.rejects(reviewFunds(pool, 0, { ...paid, state: "approved" }), {
    code: "ER_NO_REFERENCED_ROW_2",
  });
  assert.equal((await member("account")).frozen, 10.55);
  const [[reviewer]] = await pool.query(
    "SELECT id FROM operators WHERE login='owner'",
  );
  const reviews = await Promise.allSettled(
    [1, 2].map(() =>
      reviewFunds(pool, reviewer.id, { ...paid, state: "approved" }),
    ),
  );
  assert.equal(reviews.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(reviews.find((r) => r.status === "rejected").reason.http, 409);
  await admin("reviewFunds", { ...paid, state: "rejected", note: "重复" }, 409);
  const rejected = await member("requestFunds", funds("deposit", "188"));
  await admin("reviewFunds", {
    ...rejected,
    state: "rejected",
    note: "未到账",
  });
  const finalWallet = await member("account");
  assert.equal(finalWallet.balance, 123.45);
  assert.equal(finalWallet.frozen, 0);
  assert.deepEqual(
    finalWallet.ledger.slice(0, 5).map((l) => [l.change, l.frozenChange]),
    [
      [0, -10.55],
      [-10.55, 10.55],
      [100.01, -100.01],
      [-100.01, 100.01],
      [10.55, 0],
    ],
  );
  assert.ok((await admin("operations")).ledger[0].operator);
  // 审核通过才计充提，拒绝、冻结、管理员调账均不计盈亏。
  now = Date.now();
  const reportBody = { account: "user1", range: "today" };
  await other("personalReport", reportBody, 409);
  await member("personalReport", { ...reportBody, range: "invalid" }, 400);
  await admin("personalReport", reportBody, 403);
  const personal = await member("personalReport", reportBody);
  assert.deepEqual(personal, {
    deposit: "10.55",
    withdrawal: "10.55",
    bet: "15.00",
    payout: "30.00",
    rebate: "0.00",
    profit: "15.00",
  });
  assert.equal(
    (await member("personalReport", { ...reportBody, range: "yesterday" }))
      .profit,
    "0.00",
  );
  assert.equal(
    (await other("personalReport", { account: "user2", range: "month" })).bet,
    "0.00",
  );
  await t.test("通道配置、支付表单和异步到账", async (t) => {
    // 仅替换测试域名解析及连接目标，用隔离 HTTP 服务检查真实 POST 请求体。
    const logs = [],
      rawResponses = [];
    const prefix = "[支付通道] ";
    t.mock.method(console, "info", (line) => {
      if (line.startsWith(prefix))
        logs.push(JSON.parse(line.slice(prefix.length)));
      else rawResponses.push(line);
    });
    const submitted = [];
    const cashier = "https://checkout.example/pay?a=1&b=%2f";
    const plainUrl =
      "https://checkout.example/Pay_Order_getOrder_123456789012345678";
    const successBody =
      '  {\n  "code": 200, "data": {"pay_url":"' +
      cashier +
      '","token":"fixture-secret-token"}\n}  ';
    const failureBody = JSON.stringify({
      code: 500,
      msg: "渠道维护",
      url: cashier,
    });
    const redirectBody = "<html>\n跳转中\n</html>";
    let mode = "json",
      releaseGateway,
      markReceived;
    const received = new Promise((resolve) => {
      markReceived = resolve;
    });
    const resume = new Promise((resolve) => {
      releaseGateway = resolve;
    });
    const gateway = http
      .createServer(async (req, res) => {
        let raw = "";
        for await (const part of req) raw += part;
        const fields = Object.fromEntries(new URLSearchParams(raw));
        const [[record]] = await pool.query(
          "SELECT state FROM fund_requests WHERE payment_order=?",
          [fields.pay_orderid],
        );
        submitted.push({
          raw,
          fields,
          method: req.method,
          path: req.url,
          type: req.headers["content-type"],
          state: record?.state,
        });
        if (submitted.length === 1) {
          markReceived();
          await resume;
        }
        if (mode === "redirect")
          res.writeHead(302, { Location: cashier }).end(redirectBody);
        else if (mode === "plain") res.end(plainUrl);
        else if (mode === "failure") res.end(failureBody);
        else res.end(successBody);
      })
      .listen(0, "127.0.0.1");
    await new Promise((resolve) => gateway.once("listening", resolve));
    t.after(() => gateway.close());
    const lookup = dns.lookup;
    t.mock.method(dns, "lookup", (host, options) =>
      host === "gateway.example"
        ? Promise.resolve([{ address: "8.8.8.8", family: 4 }])
        : lookup(host, options),
    );
    t.mock.method(https, "request", (url, options, done) => {
      assert.equal(url.hostname, "gateway.example");
      return http.request(
        {
          ...options,
          hostname: "127.0.0.1",
          port: gateway.address().port,
          path: url.pathname + url.search,
        },
        done,
      );
    });
    const secret = " " + randomBytes(16).toString("hex") + " ";
    const online = { ...funds("deposit", "25"), channel: "wutong" };
    await member("requestFunds", online, 409);
    await member("savePaymentChannel", {}, 403);
    assert.deepEqual(await member("paymentChannels"), [
      {
        code: "offline",
        name: "线下充值",
        icon: "",
        rules: {
          min: "",
          max: "",
          tiers: "50,100,200,500,1000,2000",
          allowCustom: true,
        },
      },
    ]);
    await admin("savePaymentChannel", {
      code: "offline",
      enabled: false,
      revision: 1,
    });
    assert.deepEqual(await member("paymentChannels"), []);
    await member("requestFunds", funds("deposit", "5"), 409);
    await admin("savePaymentChannel", {
      code: "offline",
      name: "线下充值",
      rules: { min: "10", max: "500", tiers: "", allowCustom: true },
      icon: "alipay",
      enabled: true,
      revision: 2,
    });
    assert.equal((await member("paymentChannels"))[0].icon, "alipay");
    await member("requestFunds", funds("deposit", "9.99"), 400);
    await member("requestFunds", funds("deposit", "500.01"), 400);
    const initial = await admin("paymentChannels", { code: "wutong" });
    assert.equal(initial.adminName, "通道 1 · 梧桐支付");
    await admin("savePaymentChannel", { ...initial, adminName: "  " }, 400);
    await admin("savePaymentChannel", { ...initial, adminName: "甲通道" });
    assert.equal((await admin("paymentChannels"))[0].adminName, "甲通道");
    const rules = {
      min: "25",
      max: "1000",
      tiers: "25,100,500,1000",
      allowCustom: false,
    };
    const config = {
      code: "wutong",
      rules,
      name: "快捷充值",
      icon: "wechat",
      merchant: "10001",
      bank: "ABC",
      product: "充值",
      gateway:
        "https://Gateway.example:443/custom/Submit.html/?a=%2f&b=1+2&a=3",
      site: "https://obsolete.example",
      secret,
      enabled: true,
      revision: 2,
    };
    await admin("savePaymentChannel", { ...config, secret: "" }, 400);
    await admin(
      "savePaymentChannel",
      {
        ...config,
        gateway: "javascript:void(0)",
      },
      400,
    );
    await changeParam("payment.callbackUrl", "javascript:invalid", 400);
    await changeParam(
      "payment.callbackUrl",
      "https://user:pass@example.org",
      400,
    );
    await admin("savePaymentChannel", { ...config, icon: "unknown" }, 400);
    for (const change of [
      { min: "1001" },
      { tiers: "" },
      { tiers: "100，500" },
      { tiers: "25,25" },
      { tiers: "24,100" },
      { tiers: "100,1001" },
      { allowCustom: "false" },
    ]) {
      await admin(
        "savePaymentChannel",
        { ...config, rules: { ...rules, ...change } },
        400,
      );
    }
    await admin("savePaymentChannel", {
      ...config,
      rules: { ...rules, tiers: "25, 100,500,1000" },
    });
    await admin("savePaymentChannel", config, 409);
    const [[saved]] = await pool.query(
      "SELECT settings FROM payment_channels WHERE code='wutong'",
    );
    assert.equal(saved.settings.apiKey, secret);
    const detail = await admin("paymentChannels", { code: "wutong" });
    assert.equal(detail.adminName, "甲通道");
    assert.equal(detail.gateway, config.gateway);
    assert.equal(detail.icon, "wechat");
    assert.ok(!("site" in detail) && !("site" in saved.settings));
    assert.deepEqual(
      (await member("paymentChannels")).map((c) => c.code),
      ["offline"],
    );
    await member("requestFunds", online, 409);
    await changeParam(
      "payment.callbackUrl",
      "https://client.example/index.html#/mobile/deposit?view=records",
    );
    assert.equal(
      (await admin("parameters", { key: "payment.callbackUrl" })).value,
      "https://client.example",
    );
    assert.equal(detail.secret, secret);
    await admin("savePaymentChannel", { ...detail, secret: "" }, 400);
    await admin("savePaymentChannel", { ...detail, adminName: "乙通道" });
    assert.equal((await admin("paymentChannels"))[0].adminName, "乙通道");
    assert.deepEqual(
      await member("paymentChannels", { code: "wutong" }),
      await member("paymentChannels"),
    );
    assert.equal((await admin("paymentChannels"))[0].secret, undefined);
    assert.deepEqual((await member("paymentChannels"))[0], {
      code: "wutong",
      name: "快捷充值",
      icon: "wechat",
      rules,
    });
    for (const value of ["24", "26", "1000.01"]) {
      await member(
        "requestFunds",
        { ...funds("deposit", value), channel: "wutong" },
        400,
      );
    }
    assert.equal(submitted.length, 0);
    const firstSubmission = member("requestFunds", online);
    try {
      await Promise.race([received, firstSubmission]);
      await member("requestFunds", online, 409);
    } finally {
      releaseGateway();
    }
    const response = await firstSubmission;
    const { id } = response;
    assert.deepEqual(response, { id, paymentUrl: cashier });
    const [payment] = submitted;
    assert.equal(payment.method, "POST");
    assert.equal(payment.state, "pending");
    assert.match(payment.type, /^application\/x-www-form-urlencoded/);
    assert.equal(payment.fields.pay_productname, "充值");
    assert.equal(Object.keys(payment.fields).length, 9);

    await member("requestFunds", { ...online, channel: "offline" }, 409);
    await admin("reviewFunds", { id, state: "approved" }, 409);
    assert.equal(payment.path, "/custom/Submit.html/?a=%2f&b=1+2&a=3");
    assert.equal(submitted.length, 1);
    const {
      pay_orderid: orderid,
      pay_applydate: date,
      pay_md5sign,
    } = payment.fields;
    assert.match(orderid, /^[0-9a-f]{20}$/);
    const md5 = (str) =>
      createHash("md5")
        .update(str + "&key=" + secret)
        .digest("hex")
        .toUpperCase();
    assert.equal(
      pay_md5sign,
      md5(
        `pay_amount=25.00&pay_applydate=${date}&pay_bankcode=ABC&pay_callbackurl=https://client.example/api/pay/wutong/return&pay_memberid=10001&pay_notifyurl=https://client.example/api/pay/wutong/notify&pay_orderid=${orderid}`,
      ),
    );
    // 复制为新通道后使用独立的开关和渠道编码，不能用原申请标识跨通道重试。
    const copy = {
      ...detail,
      code: "wutong_0123456789abcdef",
      revision: 0,
      adminName: "乙通道副本",
      bank: "COPY",
      enabled: false,
    };
    await member("savePaymentChannel", copy, 403);
    await admin("savePaymentChannel", { ...copy, secret: "" }, 400);
    await admin("savePaymentChannel", copy);
    await admin("savePaymentChannel", copy, 409);
    const copied = await admin("paymentChannels", { code: copy.code });
    assert.equal(copied.revision, 1);
    assert.equal(copied.secret, secret);
    assert.equal(copied.gateway, detail.gateway);
    assert.equal(copied.enabled, false);
    assert.deepEqual(copied.rules, rules);
    const otherOrder = { ...funds("deposit", "1000"), channel: copy.code };
    await member("requestFunds", otherOrder, 409);
    await admin("savePaymentChannel", {
      code: copy.code,
      revision: 1,
      enabled: true,
    });
    await member("requestFunds", { ...online, channel: copy.code }, 409);
    await member(
      "requestFunds",
      { ...funds("deposit", "40"), channel: copy.code },
      400,
    );
    await changeParam("payment.callbackUrl", "https://new.example:8443/");

    mode = "redirect";
    const duplicate = await member("requestFunds", otherOrder);
    assert.equal(duplicate.paymentUrl, cashier);
    assert.equal(submitted.length, 2);
    assert.equal(
      submitted[1].fields.pay_notifyurl,
      "https://new.example:8443/api/pay/wutong/notify",
    );
    assert.equal(
      submitted[1].fields.pay_callbackurl,
      "https://new.example:8443/api/pay/wutong/return",
    );
    assert.equal(submitted[1].fields.pay_bankcode, "COPY");
    assert.equal(payment.fields.pay_bankcode, "ABC");

    await admin("savePaymentChannel", {
      code: copy.code,
      revision: 2,
      enabled: false,
    });
    mode = "failure";
    const retryOrder = { ...funds("deposit", "25"), channel: "wutong" };
    await member("requestFunds", retryOrder, 502);
    mode = "json";
    const second = await member("requestFunds", retryOrder);
    assert.equal(second.paymentUrl, cashier);
    assert.equal(submitted.length, 4);
    assert.notEqual(
      submitted[2].fields.pay_orderid,
      submitted[3].fields.pay_orderid,
    );
    assert.equal(
      submitted[3].fields.pay_notifyurl,
      submitted[1].fields.pay_notifyurl,
    );
    // 即使原客户端重复使用同一申请标识，成功后再次提交也必须重新请求网关。
    mode = "plain";
    const nextOrder = await member("requestFunds", online);
    assert.equal(nextOrder.paymentUrl, plainUrl);
    assert.notEqual(nextOrder.id, id);
    assert.equal(submitted.length, 5);
    assert.equal(new Set(submitted.map((x) => x.fields.pay_orderid)).size, 5);
    assert.equal(
      submitted[4].fields.pay_notifyurl,
      submitted[1].fields.pay_notifyurl,
    );
    await changeParam("payment.callbackUrl", "");
    await member("requestFunds", online, 409);
    await admin("savePaymentChannel", {
      ...config,
      revision: 4,
      secret: randomBytes(16).toString("hex"),
      enabled: false,
    });
    await member(
      "requestFunds",
      { ...funds("deposit", "25"), channel: "wutong" },
      409,
    );
    const url =
      "http://127.0.0.1:" + server.address().port + "/api/pay/wutong/";
    const notify = (changes = {}, path = "notify") => {
      const data = {
        amount: "25",
        datetime: "2026-12-26 12:00:00",
        memberid: "10001",
        orderid,
        returncode: "00",
        transaction_id: "trade1",
        ...changes,
      };
      const sign = md5(
        Object.entries(data)
          .map(([k, v]) => k + "=" + v)
          .join("&"),
      );
      return fetch(url + path, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ sign, ...data }),
      });
    };
    assert.equal((await notify({}, "return")).status, 303);
    for (const change of [
      { amount: "26" },
      { memberid: "10002" },
      { returncode: "01" },
      { sign: "invalid" },
    ])
      assert.equal((await notify(change)).status, 400);
    assert.equal((await member("account")).balance, 123.45);
    const replies = await Promise.all([notify(), notify()]);
    for (const reply of replies) assert.equal(await reply.text(), "OK");
    assert.equal(
      (await notify({ orderid: submitted[3].fields.pay_orderid })).status,
      409,
    );
    assert.equal((await member("account")).balance, 148.45);
    await member("requestFunds", online, 409);
    assert.equal(submitted.length, 5);
    const record = (await admin("fundRequests", { state: "approved" }))
      .items[0];
    assert.equal(record.paymentOrder, orderid);
    assert.equal(record.trade, "trade1");
    assert.equal(record.channelName, "快捷充值");
    assert.equal((await member("personalReport", reportBody)).deposit, "35.55");
    const events = logs.filter((x) => x.order === orderid);
    const sent = events.find((x) => x.event === "通道下单请求");
    assert.equal(sent.fields.pay_amount, "25.00");
    assert.equal(sent.apiKey, secret);
    assert.ok(!JSON.stringify(payment.fields).includes(secret.trim()));
    assert.ok(
      logs.every(
        (x) =>
          x.event === "通道下单请求" ||
          !JSON.stringify(x).includes(secret.trim()),
      ),
    );
    assert.deepEqual(sent.fields, payment.fields);
    assert.equal(sent.gateway, config.gateway);
    assert.equal(sent.channel, "wutong");
    const flow = logs.filter((x) => x.traceId === sent.traceId);
    assert.ok(
      flow.some(
        (x) =>
          x.event === "通道下单响应" &&
          x.status === 200 &&
          x.body === undefined,
      ),
    );
    assert.ok(
      flow.some(
        (x) =>
          x.event === "通道响应原文" &&
          x.bytes === Buffer.byteLength(successBody),
      ),
    );
    assert.deepEqual(rawResponses, [
      successBody,
      redirectBody,
      failureBody,
      successBody,
      plainUrl,
    ]);
    assert.ok(flow.some((x) => x.event === "响应完成" && x.status === 200));
    assert.ok(logs.some((x) => x.location === cashier && x.status === 302));
    assert.ok(logs.some((x) => x.code === 500 && x.msg === "渠道维护"));
    assert.ok(logs.some((x) => x.event === "支付链接解析失败"));
    assert.ok(events.some((x) => x.message === "支付通知无效"));

    assert.equal(events.filter((x) => x.event === "通道下单请求").length, 1);
    for (const event of ["入账完成", "重复通知"])
      assert.equal(events.filter((x) => x.event === event).length, 1, event);
    assert.ok(
      flow.some((x) => x.event === "发送表单" && x.body === payment.raw),
    );
    assert.ok(flow.some((x) => x.paymentUrl === cashier));
    for (const event of ["异步通知", "页面回跳"]) {
      const entry = events.find((x) => x.event === event);
      assert.equal(entry.fields.transaction_id, "trade1");
      assert.equal(entry.fields.memberid, "10001");
      assert.match(entry.fields.sign, /^[0-9A-F]{32}$/);
    }
  });
  const ro = async (key, path) =>
    fetch(
      "http://127.0.0.1:" + server.address().port + "/api/readonly/" + path,
      { headers: { authorization: "Bearer " + key } },
    );
  const issue = async () =>
    (await member("access", { ...owner, action: "issue", password })).key;
  const key = await issue();
  assert.equal((await (await ro(key, "profile")).json()).login, "user1");
  assert.equal((await (await ro(key, "orders?size=1")).json()).items.length, 1);
  assert.equal((await ro(key, "orders?size=0")).status, 400);
  const status = await member("access", { ...owner, action: "status" });
  assert.equal(status.calls.length, 2);
  assert.equal(status.key, undefined);
  const replacement = await issue();
  assert.equal((await ro(key, "profile")).status, 401);
  await member("access", { ...owner, action: "revoke" });
  assert.equal((await ro(replacement, "profile")).status, 401);
  const lastKey = await issue();
  const next = randomBytes(18).toString("hex");
  const second = session("member");
  await auth(second, "login", "user1");
  await member("password", { ...owner, old: next, password: next }, 400);
  await member("password", { ...owner, old: password, password: next });
  await second("account", {}, 401);
  await member("account", {}, 401);
  assert.equal((await ro(lastKey, "profile")).status, 401);
  await auth(member, "login", "user1", undefined, 400);
  await member("login", {
    login: "user1",
    password: next,
    challenge: (await member("captcha")).id,
    captcha: answer,
  });
  assert.equal((await member("account")).orders.length, 1);
  const recovery = await member("recoveryCode", { ...owner, password: next });
  const recover = async (expected) =>
    member(
      "recover",
      {
        code: recovery.code,
        password,
        login: "user1",
        challenge: (await member("captcha")).id,
        captcha: answer,
      },
      expected,
    );
  await recover(200);
  await member("account", {}, 401);
  await recover(400);
  await auth(member, "login", "user1");
});
