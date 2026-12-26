const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const code = ts.transpileModule(fs.readFileSync("src/live-room.ts", "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const live = {};
const snapshot = {
  messages: [],
  self: "self",
  epoch: "epoch",
  seq: 1,
  period: 4,
  now: 10,
  phase: "等待下注",
};
let calls = 0;
const connections = [];
/** 可控制的浏览器连接，检验失败重连与切换房间时客户端发送的游标。 */
class Socket {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    connections.push(this);
    this.readyState = 0;
    this.sent = [];
  }
  open() {
    this.readyState = 1;
    this.onopen();
  }
  send(msg) {
    this.sent.push(JSON.parse(msg));
  }
  receive(value) {
    this.onmessage({ data: JSON.stringify(value) });
  }
  close() {
    this.readyState = 3;
    this.onclose({ code: 1006 });
  }
}
new Function("exports", "require", "WebSocket", "location", code)(
  live,
  () => ({
    api: async () => {
      calls++;
      return snapshot;
    },
    member: { value: "test" },
  }),
  Socket,
  { protocol: "https:", host: "local.test" },
);

test("群事件按稳定编号去重、撤单、维护三期和百条限制", () => {
  const joined = { key: "self", name: "***abc", avatar: 1 };
  const messages = Array.from({ length: 101 }, (_, i) => ({
    id: "bet" + i,
    at: 10,
    type: "bet",
    period: 4,
    key: "self",
  }));
  const patch = { seq: 2, joined, messages };
  const s = live.mergeRoom(live.mergeRoom(snapshot, patch), patch);
  assert.ok(!("members" in s));
  assert.equal(s.messages.length, 100);
  assert.equal(s.messages[0].id, "bet1");
  assert.equal(s.messages[0].mine, 1);
  assert.equal(
    live.mergeRoom(s, { seq: 3, removed: "bet1" }).messages.length,
    99,
  );
  let next = s;
  for (const period of [5, 6, 7, 8]) {
    next = live.mergeRoom(next, {
      seq: period,
      period,
      messages: [
        { type: "start", id: "start" + period, period, at: period * 10 },
      ],
    });
  }
  assert.deepEqual(
    next.messages.map((m) => m.period),
    [5, 6, 7, 8],
  );
});

test("重连从最后序号补发，切换彩种复用同一 WSS 连接", async () => {
  let state;
  const follow = (g) =>
    live.followRoom(
      g,
      (s) => (state = s),
      () => {},
    );
  let stop = follow("a");
  try {
    await new Promise(setImmediate);
    const a = connections[0];
    assert.equal(a.url, "wss://local.test/api/room/live");
    a.open();
    a.receive({ game: "a", ready: true, seq: 1 });
    a.receive({
      game: "a",
      seq: 2,
      messages: [{ id: "start4", type: "start", period: 4, at: 1 }],
    });
    assert.equal(a.sent[0].roomTest, undefined);
    a.receive({
      game: "a",
      feed: { enabled: true, members: [{ key: "fixture" }], messages: [] },
    });
    a.receive({
      game: "a",
      feed: { message: { type: "bet", id: "sample", period: 4, at: 11 } },
    });
    assert.ok(!("members" in state));
    assert.deepEqual(
      state.messages.map((m) => m.id),
      ["start4", "sample"],
    );
    assert.equal(state.seq, 2);
    assert.equal(state.testing, true);
    a.receive({
      game: "a",
      feed: { enabled: false, members: [], messages: [] },
    });
    assert.ok(!("members" in state));
    assert.deepEqual(
      state.messages.map((m) => m.id),
      ["start4"],
    );
    assert.ok(!state.testing);
    a.close();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const b = connections[1];
    b.open();
    assert.equal(b.sent[0].seq, 2);
    assert.equal(calls, 1);
    b.receive({ game: "a", seq: 3, joined: { key: "third" } });
    b.receive({ game: "a", ready: true, seq: 3 });
    assert.ok(!("members" in state));
    stop();
    stop = follow("b");
    await new Promise(setImmediate);
    assert.equal(connections.length, 2);
    assert.equal(b.sent.at(-1).game, "b");
    b.receive({ game: "a", seq: 2, joined: { key: "wrong" } });
    b.receive({ game: "b", ready: true, seq: 1 });
    b.receive({ game: "b", feed: { members: [{ key: "fixture" }] } });
    assert.ok(!("members" in state));
    assert.equal(state.messages.length, 0);
  } finally {
    stop();
  }
});
test("房间快照同时刷新封盘、开奖和当前期号", () => {
  const state = live.mergeRoom(snapshot, {
    seq: 2,
    replace: true,
    period: "3520628",
    closes: 1000,
    draw: 31000,
    messages: [{ type: "draw", period: "3520627", nums: [7, 1, 3] }],
  });
  assert.equal(state.draw - state.closes, 30000);
  assert.equal(state.messages[0].period, "3520627");
  const stopped = live.mergeRoom(state, {
    seq: 3,
    replace: true,
    period: null,
    phase: "已停用",
  });
  assert.equal(stopped.draw, null);
  assert.equal(stopped.closes, null);
});

test("晚到的开奖先发，下期开始和下注各隔三秒，下注之间不延时", () => {
  const timeline = live.roomTimeline();
  const event = (type, period, at, id = type + period) => ({
    type,
    period,
    at,
    id,
  });
  const messages = [
    event("start", 1, 0),
    event("bet", 1, 5000),
    event("stop", 1, 10000),
  ];
  const ids = (now) => timeline(messages, now).visible.map((m) => m.id);
  assert.deepEqual(ids(14000), ["start1", "bet1", "stop1"]);
  messages.push(
    event("draw", 1, 15000),
    event("start", 2, 14000),
    event("bet", 2, 16000, "first"),
    event("bet", 2, 17000, "second"),
  );
  assert.equal(ids(22000).at(-1), "draw1");
  assert.equal(timeline(messages, 24000).delay, 1000);
  assert.equal(ids(25000).at(-1), "start2");
  const start = timeline(messages, 25000).visible.at(-1);
  assert.equal(start.shownAt, 25000);
  assert.equal(start.at, 14000);
  assert.equal(ids(27999).at(-1), "start2");
  assert.deepEqual(ids(28000).slice(-2), ["first", "second"]);
  messages.push(event("stop", 2, 28100), event("draw", 2, 28200));
  assert.equal(ids(29000).at(-1), "second");
  assert.equal(ids(31000).at(-1), "stop2");
  assert.equal(ids(34000).at(-1), "draw2");
  assert.equal(
    live.roomTimeline()(messages, 50000).visible.length,
    messages.length,
  );
});

test("换期与重连时保留最近三期测试记录，按期开盘后显示且不重复播报", () => {
  const event = (type, period, at) => ({ period, type, at, id: type + period });
  const state = {
    period: "4",
    messages: ["1", "2", "3"]
      .flatMap((p, i) => [
        event("start", p, i * 20000),
        event("stop", p, i * 20000 + 10000),
        event("draw", p, i * 20000 + 14000),
      ])
      .concat(event("start", "4", 60000)),
  };
  const extra = ["0", "1", "2", "3", "4", "5"].map((p, i) =>
    event("bet", p, (i - 1) * 20000 + 4000),
  );
  const ordered = live.mergeBets(state, extra);
  assert.deepEqual(
    ordered.map((m) => m.id),
    [
      "start1",
      "bet1",
      "stop1",
      "draw1",
      "start2",
      "bet2",
      "stop2",
      "draw2",
      "start3",
      "bet3",
      "stop3",
      "draw3",
      "start4",
      "bet4",
    ],
  );
  const timeline = live.roomTimeline();
  timeline(state.messages, 68000);
  assert.equal(timeline(ordered, 68001).visible.length, 14);
  assert.equal(timeline(ordered, 69000).visible.length, 14);
});

test("仅测试流显示头像角标，保留真实会员头像和昵称", () => {
  const start = { type: "start", period: "1", at: 1, id: "start" };
  const real = { type: "bet", period: "1", at: 2, id: "real", name: "***888" };
  const extra = { ...real, at: 3, id: "test", name: "模拟123", avatar: 12 };
  const merged = live.mergeBets({ messages: [start, real] }, [extra]);
  assert.equal(merged[1], real);
  assert.equal(merged[1].generated, undefined);
  assert.equal(merged[2].generated, true);
  assert.equal(merged[2].avatar, 12);
  assert.equal(merged[2].name, "***123");
  assert.equal(extra.name, "模拟123");
});

test("连续换期、补发和重连均只留当前期与三个历史期，停用时只留三期", () => {
  let state = { ...snapshot, period: null };
  const all = [];
  for (let i = 1; i <= 500; i++) {
    const period = "S" + String(i * 7).padStart(6, "0");
    const messages = ["start", "bet", "stop", "draw"].map((type, n) => ({
      id: type + period,
      period,
      type,
      at: i * 10 + n,
    }));
    all.push(...messages);
    state = live.mergeRoom(state, { seq: i + 1, period, messages });
    assert.equal(state.messages.length, Math.min(i, 4) * 4);
  }
  const keys = (ms) => ms.map((m) => m.id);
  const expected = keys(all.slice(-16));
  assert.deepEqual(keys(state.messages), expected);
  state = live.mergeRoom(state, { seq: 502, messages: all.slice(0, 8) });
  assert.deepEqual(keys(state.messages), expected);
  const replay = live.mergeRoom(snapshot, {
    seq: 503,
    replace: true,
    period: state.period,
    messages: all,
  });
  assert.deepEqual(keys(replay.messages), expected);
  assert.deepEqual(
    keys(live.mergeRoom(replay, { seq: 504, period: null }).messages),
    keys(all.slice(-12)),
  );
});
test("测试消息按期清理，每期只留最近一百条", () => {
  const messages = Array.from({ length: 6 * 120 }, (_, i) => ({
    type: "bet",
    period: String(Math.floor(i / 120)),
    at: i,
    id: String(i),
  }));
  const kept = live.trimRoomHistory(messages, "5", true);
  assert.equal(kept.length, 400);
  assert.equal(kept[0].id, "260");
  assert.deepEqual(
    [...new Set(kept.map((m) => m.period))],
    ["2", "3", "4", "5"],
  );
});

test("开奖卡片可见并完成派奖才开始轮播，补发与测试动态不重播", () => {
  const rotate = live.winnerRotation();
  const draw = { type: "draw", period: "002", at: 1000 };
  const winners = [
    { name: "***111", prize: "90.00" },
    { name: "***222", prize: "12.34" },
  ];
  const awards = { period: "002", winners };
  assert.equal(rotate("a", awards, [], 1000), undefined);
  assert.equal(
    rotate("a", { ...awards, winners: null }, [draw], 3000),
    undefined,
  );
  const patch = live.mergeRoom(snapshot, {
    replace: true,
    seq: 2,
    messages: [draw],
    awards,
  });
  const run = rotate("a", patch.awards, [draw], 4000);
  assert.deepEqual(live.activeWinner(run, 4000), winners[0]);
  assert.deepEqual(
    live.activeWinner(rotate("a", awards, [draw], 7000), 7000),
    winners[1],
  );
  assert.equal(live.activeWinner(run, 10000).simulated, true);
  assert.equal(live.activeWinner(run, 34000), undefined);
  assert.equal(
    live.activeWinner(live.winnerRotation()("a", awards, [draw], 90000), 90000),
    undefined,
  );
});

test("真实中奖优先，模拟气泡补足十条并避开真实昵称", () => {
  const draw = { type: "draw", period: "100", at: 5000 };
  const rotate = live.winnerRotation();
  const run = rotate("a", { period: "100", winners: [] }, [draw], 5000);
  assert.equal(run.rows.length, 10);
  assert.equal(new Set(run.rows.map((w) => w.name)).size, 10);
  assert.ok(run.rows.every((w) => /^\*{3}\d{3}$/.test(w.name)));
  assert.ok(
    run.rows.every(
      (w, i) => w.simulated && (!i || +w.prize <= +run.rows[i - 1].prize),
    ),
  );
  assert.equal(live.activeWinner(run, 35000), undefined);
  for (const count of [1, 9, 10]) {
    // 复用同一期模拟昵称，强制触发重名处理。
    const winners = run.rows
      .slice(0, count)
      .map(({ name }) => ({ name, prize: "1.00" }));
    const mixed = live.winnerRotation()(
      "a",
      { period: "100", winners },
      [draw],
      5000,
    );
    assert.equal(mixed.rows.length, 10);
    assert.deepEqual(mixed.rows.slice(0, count), winners);
    assert.ok(mixed.rows.slice(count).every((w) => w.simulated));
    assert.equal(new Set(mixed.rows.map((w) => w.name)).size, 10);
    assert.equal(winners.length, count);
  }
});

test("大倒计时省略零小时，最后 60 秒只显示秒数，顶栏保持原有格式", () => {
  for (const [seconds, value] of [
    [0, "0"],
    [59, "59"],
    [60, "60"],
    [61, "01:01"],
    [184, "03:04"],
    [3599, "59:59"],
    [3600, "01:00:00"],
    [90001, "25:00:01"],
  ])
    assert.equal(live.roomCountdown(seconds, true), value);
  assert.equal(live.roomCountdown(60), "01:00");
  assert.equal(live.roomCountdown(184), "03:04");
});
