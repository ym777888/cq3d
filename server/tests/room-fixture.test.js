import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { betLimits } from "../src/parameters.js";
import assert from "node:assert/strict";
import {
  createRoomFixture,
  testMembers,
  testMessage,
} from "../src/room-fixture.js";
/** 模拟数据库参数，沿用正式受注的 betLimits 解析和取交集逻辑。 */
function fixturePool(min = "1", max = "100000", round = "") {
  const config = { "bet.min": min, "bet.max": max, "bet.round": round };
  return {
    execute: async (sql) => [
      sql.includes("global_parameters")
        ? Object.entries(config).map(([param_key, param_value]) => ({
            param_key,
            param_value,
          }))
        : [],
    ],
  };
}
test("测试房间仅在开放期显示符合限额的消息", async () => {
  const limits = await betLimits(fixturePool());
  const room = {
    round: () => ({ period: "S1", open: true }),
    members: testMembers(),
    spent: new Map(),
    rules: [
      { play: "和值", option_key: "10", min_amount: "9.5", max_amount: "10.5" },
    ],
  };
  assert.ok(room.members.length >= 3 && room.members.length <= 10);
  for (let i = 0; i < 100; i++) {
    const m = testMessage(room, 100 + i, limits);
    assert.equal(m.cents, 1000);
    assert.equal(m.label, "和值 10");
    assert.ok(
      room.members.some((p) => p.avatar === m.avatar && p.key === m.key),
    );
  }
  room.round = () => ({ period: "S1", open: false });
  assert.equal(testMessage(room, 75100, limits), undefined);
  room.round = () => ({ period: "S2", open: true });
  room.rules[0].max_amount = "9.99";
  assert.equal(testMessage(room, 101, limits), undefined);
});

test("测试成员按人跨玩法累计，全局单注与每轮限注均不能突破", async () => {
  const room = {
    round: () => ({ period: "P1", open: true }),
    members: testMembers(),
    spent: new Map(),
    rules: [{ play: "大", min_amount: 1, max_amount: 100000 }],
  };
  const limits = await betLimits(fixturePool("9.5", "10.5", "20.99"));
  const totals = new Map();
  for (let i = 0; i < room.members.length * 2; i++) {
    room.rules[0].play = i % 2 ? "小" : "大";
    const message = testMessage(room, i, limits);
    assert.equal(message.cents, 1000);
    totals.set(message.key, (totals.get(message.key) ?? 0) + message.cents);
  }
  assert.equal(totals.size, room.members.length);
  assert.ok([...totals.values()].every((v) => v === 2000));
  assert.equal(testMessage(room, 99, limits), undefined);
  const raised = await betLimits(fixturePool("5", "10", "25"));
  assert.equal(testMessage(room, 100, raised).cents, 500);
  room.rules[0].max_amount = 4;
  assert.equal(testMessage(room, 101, raised), undefined);
});

test("消息截断和本期中途开启限注不释放已用额度", async () => {
  const room = {
    round: () => ({ period: "P1", open: true }),
    members: testMembers().slice(0, 1),
    spent: new Map(),
    rules: [{ play: "单", min_amount: 1, max_amount: 1 }],
  };
  const unlimited = await betLimits(fixturePool());
  for (let i = 0; i < 101; i++)
    assert.equal(testMessage(room, i, unlimited).cents, 100);
  const limited = await betLimits(fixturePool("1", "100", "101.99"));
  assert.equal(testMessage(room, 102, limited), undefined);
});

test("无人在线时继续生成，重启恢复开关，关闭后保持停用", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cq-room-")),
    file = join(dir, "room-tests.local");
  let at = 1000;
  const clock = {
    get: () => ({
      period: "S" + Math.floor(at / 1000),
      state: "open",
      deadline: at + 10000,
    }),
  };
  const open = () => {
    const f = createRoomFixture(fixturePool("7", "7", "7"), () => at, file);
    f.bindCycles(clock);
    return f;
  };
  let fixture = open();
  t.after(() => {
    fixture.close();
    rmSync(dir, { recursive: true, force: true });
  });
  fixture.set("pc28", true);
  fixture.set("pc28", true);
  at += 1000;
  fixture.onCycle("pc28", clock.get());
  await delay(1150);
  let snapshot;
  const leave = fixture.subscribe("pc28", (data) => {
    snapshot = data;
  });
  assert.equal(snapshot.messages[0].period, "S2");
  assert.equal(snapshot.messages[0].cents, 700);
  const players = fixture.status("pc28").players;
  fixture.onCycle("pc28", { period: null, state: "idle" });
  fixture.onCycle("pc28", clock.get());
  assert.equal(fixture.status("pc28").players, players);
  assert.equal(snapshot.messages[0].period, "S2");
  leave();
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { pc28: 1000 });
  fixture.close();
  fixture = open();
  assert.equal(fixture.status("pc28").period, "S2");
  assert.equal(fixture.status("fc3d").enabled, false);
  fixture.set("pc28", false);
  fixture.close();
  fixture = open();
  assert.equal(fixture.status("pc28").enabled, false);
});

test("连续五期均在开盘生成测试消息，跨期和重连仅保留最近三期与当前期", async (t) => {
  let at = 0,
    cycle = { period: null, state: "idle" };
  const fixture = createRoomFixture(fixturePool(), () => at);
  t.after(() => fixture.close());
  fixture.bindCycles({ get: () => cycle });
  fixture.set("pc28", true);
  const move = (period, state) => {
    cycle = { period, state, deadline: at + 10000 };
    fixture.onCycle("pc28", cycle);
  };
  for (let i = 1; i <= 5; i++) {
    at = i * 20000;
    move("P" + i, "open");
    await delay(1150);
    move("P" + i, "closed");
    if (i === 3) move(null, "idle");
    let view;
    const leave = fixture.subscribe("pc28", (data) => (view = data));
    assert.deepEqual(
      view.messages.map((m) => m.period),
      Array.from(
        { length: Math.min(i, 4) },
        (_, j) => "P" + (Math.max(i - 3, 1) + j),
      ),
    );
    leave();
  }
  let last;
  fixture.subscribe("pc28", (data) => (last = data));
  fixture.set("pc28", false);
  assert.deepEqual(last, { enabled: false, messages: [] });
});
