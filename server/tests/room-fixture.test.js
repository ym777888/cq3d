import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRoomFixture, testMembers, testMessage } from "./room-fixture.js";
test("测试房间仅在开放期显示符合限额的消息", () => {
  const room = {
    round: () => ({ period: "S1", open: true }),
    members: testMembers(),
    rules: [
      { play: "和值", option_key: "10", min_amount: "9.5", max_amount: "10.5" },
    ],
  };
  assert.ok(room.members.length >= 3 && room.members.length <= 10);
  for (let i = 0; i < 100; i++) {
    const m = testMessage(room, 100 + i);
    assert.equal(m.cents, 1000);
    assert.equal(m.label, "和值 10");
    assert.ok(
      room.members.some((p) => p.avatar === m.avatar && p.key === m.key),
    );
  }
  room.round = () => ({ period: "S1", open: false });
  assert.equal(testMessage(room, 75100), undefined);
  room.round = () => ({ period: "S2", open: true });
  room.rules[0].max_amount = "9.99";
  assert.equal(testMessage(room, 101), undefined);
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
    const f = createRoomFixture({ execute: async () => [[]] }, () => at, file);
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
  const fixture = createRoomFixture({ execute: async () => [[]] }, () => at);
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
