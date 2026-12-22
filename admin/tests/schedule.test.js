import test from "node:test";
import assert from "node:assert/strict";
import {
  scheduleFor,
  operatingState,
  normalizeSchedule,
  restoreSchedules,
  localClock,
} from "../src/schedule.js";
const state = (game, stamp, status = "启用") =>
  operatingState(
    { game, status, schedule: scheduleFor(game) },
    Date.parse(stamp),
  );
test("按游戏规则区分夏冬令时和秒级边界", () => {
  for (const name of ["加拿大PC28", "加拿大28(3D)"]) {
    for (const [day, end, start] of [
      ["2026-12-18", "11", "12"],
      ["2026-06-18", "10", "11"],
    ]) {
      assert.equal(state(name, day + "T" + end + ":56:29Z"), "运营中");
      assert.equal(state(name, day + "T" + end + ":56:30Z"), "非运营时段");
      assert.equal(state(name, day + "T" + start + ":29:29Z"), "非运营时段");
      assert.equal(state(name, day + "T" + start + ":29:30Z"), "运营中");
    }
  }
});
test("当地首末期、停用、跨天及休市", () => {
  assert.equal(state("宾果28(3D)", "2026-12-17T23:00Z"), "运营中");
  assert.equal(state("宾果28(3D)", "2026-12-18T15:55Z"), "非运营时段");
  assert.equal(state("福彩3D", "2026-12-18T12:45Z"), "封盘待开奖");
  assert.equal(state("福彩3D", "2026-12-18T13:15Z"), "运营中");
  assert.equal(state("体彩排列3", "2026-12-18T13:09Z"), "封盘待开奖");
  assert.equal(state("体彩排列3", "2026-12-18T13:10Z", "停用"), "已停用");
  assert.equal(state("体彩排列3", "2026-09-30T16:00Z"), "休市");
  assert.equal(
    localClock("Asia/Shanghai", Date.parse("2026-12-17T16:00Z")).time,
    "00:00",
  );
});
test("旧缓存、手动覆盖、无效值及恢复默认", () => {
  const game = "福彩3D",
    row = { game };
  restoreSchedules([row]);
  const old = { ...row.schedule };
  row.schedule.start = "08:00";
  restoreSchedules([row]);
  assert.deepEqual(row.schedule, old);
  row.schedule = { mode: "custom", start: "09:00", end: "18:00", zone: "UTC" };
  restoreSchedules([row]);
  assert.equal(row.schedule.start, "09:00");
  for (const end of ["09:00", "25:00", ""])
    assert.throws(() => normalizeSchedule(game, { ...row.schedule, end }));
});
