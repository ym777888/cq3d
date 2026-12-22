import { test } from "node:test";
import assert from "node:assert/strict";
import { gameAlerts } from "../src/monitor.js";
test("调度异常与缺号告警分开，休市和无自动结果的站内期次不误报", () => {
  const at = 100000,
    health = { last: at },
    cycle = { phase: "休市" };
  assert.deepEqual(gameAlerts(cycle, health, { site: true, draw: 1 }, at), []);
  assert.deepEqual(gameAlerts(cycle, health, { site: false, draw: 1 }, at), [
    "上期结果逾期未发布",
  ]);
  assert.deepEqual(gameAlerts(cycle, { last: 0 }, null, at), ["调度心跳超时"]);
  assert.deepEqual(gameAlerts({ deadline: 1 }, { failed: true }, null, at), [
    "调度执行失败",
    "阶段切换超时",
  ]);
});
