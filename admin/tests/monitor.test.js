import { test } from "node:test";
import assert from "node:assert/strict";
import { clockTime, countdown } from "../src/monitor.js";

test("监控使用北京时间，倒计时支持跨日、封盘及无期次", () => {
  assert.equal(clockTime(Date.UTC(2026, 0, 1, 17, 2, 3)), "01:02:03");
  assert.equal(clockTime(null), "—");
  assert.equal(countdown(86400000, 0), "24:00:00");
  assert.equal(countdown(1001, 1000), "00:00:01");
  assert.equal(countdown(0, 1000), "00:00:00");
  assert.equal(countdown(null, 1000), "—");
});
