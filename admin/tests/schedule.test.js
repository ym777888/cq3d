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

import { newGameDraft } from "../src/model.js";
test("新增彩种默认停用，允许待确认和自定义时段", () => {
  const draft = newGameDraft();
  assert.equal(draft.status, "停用");
  assert.equal(draft.latestDrawApi, "");
  draft.game = "测试彩种";
  assert.equal(normalizeSchedule(draft.game, draft.schedule).mode, "pending");
  assert.throws(() => scheduleFor(draft.game), /暂无内置时段/);
  Object.assign(draft.schedule, {
    mode: "custom",
    start: "18:00",
    end: "04:00",
  });
  assert.equal(normalizeSchedule(draft.game, draft.schedule).start, "18:00");
  assert.equal(newGameDraft().schedule.mode, "pending");
});
test("重庆时时彩两段运营窗口", () => {
  for (const [time, result] of [
    ["00:09", "非运营时段"],
    ["00:10", "运营中"],
    ["03:10", "休市"],
    ["07:09", "休市"],
    ["07:10", "运营中"],
    ["23:50", "非运营时段"],
  ])
    assert.equal(
      state("重庆时时彩", "2026-12-25T" + time + ":00+08:00"),
      result,
    );
});

test("自定义彩种从采集配置读取休市起止", () => {
  const row = {
    game: "新彩种",
    status: "启用",
    schedule: {
      mode: "custom",
      start: "08:00",
      end: "10:00",
      zone: "Asia/Shanghai",
    },
    collection: { breakStart: "09:00", breakEnd: "09:20" },
  };
  assert.equal(
    operatingState(row, Date.parse("2026-12-25T09:00:00+08:00")),
    "休市",
  );
  assert.equal(
    operatingState(row, Date.parse("2026-12-25T09:20:00+08:00")),
    "运营中",
  );
});
