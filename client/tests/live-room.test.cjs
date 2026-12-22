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
  assert.equal(live.mergeRoom(s, { seq: 4, period: 7 }).messages.length, 0);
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
