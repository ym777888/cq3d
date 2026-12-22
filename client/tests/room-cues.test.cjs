const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const code = ts.transpileModule(fs.readFileSync("src/room-cues.ts", "utf8"), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;

/** 可控服务器时间和浏览器计时器，不依赖实际音频设备。 */
function fixture() {
  let now = 0,
    id = 0;
  const queue = new Map(),
    events = [],
    mod = {};
  new Function("exports", "setTimeout", "clearTimeout", code)(
    mod,
    (callback, delay) => {
      queue.set(++id, { due: now + delay, callback });
      return id;
    },
    (k) => queue.delete(k),
  );
  const cues = mod.roomCues(
    () => now,
    (cue, offset) => events.push([now, cue, offset || 0]),
  );
  function advance(t) {
    now = t;
    for (const [key, value] of queue)
      if (value.due <= now) {
        queue.delete(key);
        value.callback();
      }
  }
  return { ...cues, advance, events };
}
const draw = (period, at) => ({ period, at, type: "draw", nums: [0, 1, 2] });
const initial = {
  period: "12",
  closes: 8000,
  draw: 13000,
  messages: [draw("11", -500)],
};
test("封盘和预计开奖各提前三秒，延迟公布时收到结果才播放，历史和重复快照静音", () => {
  const { advance, update, events } = fixture();
  update(initial);
  advance(4999);
  assert.deepEqual(events, []);
  advance(5000);
  update(initial);
  advance(10000);
  update(initial);
  advance(13000);
  assert.deepEqual(events, [
    [5000, "countdown", 0],
    [10000, "countdown", 0],
  ]);
  advance(19000);
  const next = {
    period: "13",
    closes: 200000,
    draw: 210000,
    messages: [...initial.messages, draw("12", 18000)],
  };
  update(next);
  update(next);
  assert.deepEqual(events.slice(2), [[19000, "open", 0]]);
});
test("同步修正截止时间，迟入房间只播剩余部分，离开后取消提示", () => {
  const { advance, update, events, cancel } = fixture();
  update(initial);
  update({ ...initial, closes: 9000 });
  advance(5000);
  assert.deepEqual(events, []);
  advance(6600);
  assert.deepEqual(events, [[6600, "countdown", 600]]);
  cancel();
  advance(10000);
  assert.equal(events.length, 1);
});

test("等待发布超过三十秒仍随本期结果播放，早于入房的历史不补播", () => {
  const { advance, update, events } = fixture();
  update(initial);
  advance(60000);
  update({ period: null, messages: [draw("10", -5000)] });
  update({ period: "13", messages: [draw("12", 13000)] });
  update({ period: "13", messages: [draw("12", 13000)] });
  assert.deepEqual(events, [[60000, "open", 0]]);
});
