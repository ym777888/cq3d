import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleAt, cycleMessages, operatingWindow } from "../src/game-cycle.js";
const game = {
  code: "pc28",
  enabled: 1,
  mode: "custom",
  zone: "UTC",
  start: "23:00",
  end: "01:00",
  cycleSeconds: 60,
  seconds: 10,
};
const start = Date.parse("2026-12-18T23:00:00Z");
test("五彩种共享阶段、跨日、重启定位，封盘后不生成号码", () => {
  for (const code of ["pc28", "ca3d", "bingo", "fc3d", "pl3"]) {
    const at = (t) => cycleAt({ ...game, code }, start + t);
    assert.equal(at(-1).phase, "非运营时段");
    assert.equal(at(0).state, "open");
    assert.equal(at(49999).state, "open");
    assert.equal(at(50000).state, "closed");
    assert.deepEqual(
      cycleMessages(at(50000)).map((m) => m.type),
      ["start", "stop"],
    );
    assert.equal(at(60000).state, "scheduled");
    assert.equal(at(64000).state, "open");
    assert.notEqual(at(64000).period, at(0).period);
    assert.equal(at(3604000).period, "S20261219000000");
    assert.equal(at(7200000).phase, "非运营时段");
    assert.equal(cycleAt({ ...game, code, enabled: 0 }, start).phase, "已停用");
  }
});
test("已有期次保留原期号和最早封盘边界，时区和休市优先", () => {
  const ext = {
    opens: start,
    closes: start + 12000,
    draw: start + 30000,
    period: "001",
    state: "open",
  };
  assert.equal(cycleAt(game, start, ext).period, "001");
  assert.equal(cycleAt(game, start + 12000, ext).state, "closed");
  assert.equal(
    operatingWindow({ ...game, zone: "America/Vancouver" }, start + 7 * 3600000)
      .start,
    start + 7 * 3600000,
  );
  assert.equal(
    cycleAt({ ...game, code: "fc3d" }, Date.parse("2026-10-01T23:00:00Z"))
      .phase,
    "休市",
  );
  assert.equal(
    cycleAt({ ...game, mode: "pending" }, start).phase,
    "时段待配置",
  );
});

test("加拿大两款按 PDT/PST 排 402 期，宾果含首末共 203 期", () => {
  const cases = [
    ...["pc28", "ca3d"].flatMap((code) =>
      ["2026-06-18", "2026-12-18"].map((day) => {
        const summer = day.includes("-06-");
        return [
          {
            code,
            zone: "America/Los_Angeles",
            start: "04:29:30",
            end: "03:56:30",
            cycleSeconds: 210,
          },
          day + "T" + (summer ? "19" : "20") + ":33:00+08:00",
          402,
          summer ? "2026-06-19T18:56:30+08:00" : "2026-12-19T19:56:30+08:00",
        ];
      }),
    ),
    [
      {
        code: "bingo",
        zone: "Asia/Taipei",
        start: "07:00:00",
        end: "23:55:00",
        cycleSeconds: 300,
      },
      "2026-12-18T07:05:00+08:00",
      203,
      "2026-12-18T23:55:00+08:00",
    ],
  ];
  for (const [info, first, count, last] of cases) {
    const step = info.cycleSeconds * 1000,
      start = Date.parse(first) - step;
    const at = (t) =>
      cycleAt({ ...info, mode: "reference", enabled: 1, seconds: 30 }, t);
    assert.equal(at(start - 1).phase, "非运营时段");
    const periods = new Set();
    for (let i = 0; i < count; i++) {
      const c = at(start + i * step + 4000);
      assert.equal(c.state, "open");
      assert.equal(c.draw, Date.parse(first) + i * step);
      periods.add(c.period);
    }
    assert.equal(periods.size, count);
    assert.equal(at(Date.parse(last) - 1).draw, Date.parse(last));
    assert.equal(at(Date.parse(last)).phase, "非运营时段");
  }
});
test("福彩3D、排列3停售后保持本期倒计时到开奖", () => {
  for (const [code, start, seconds] of [
    ["fc3d", "21:15", 1800],
    ["pl3", "21:25", 1500],
  ]) {
    const draw = Date.parse("2026-12-20T" + start + ":00+08:00");
    const at = (t) =>
      cycleAt(
        {
          code,
          enabled: 1,
          mode: "reference",
          zone: "Asia/Shanghai",
          start,
          end: start,
          cycleSeconds: 86400,
          seconds,
        },
        t,
      );
    assert.equal(at(draw - seconds * 1000 - 1).state, "open");
    assert.equal(at(draw - seconds * 1000).state, "closed");
    assert.equal(at(draw - 1).draw, draw);
    assert.equal(at(draw).state, "scheduled");
    assert.equal(at(draw + 4000).draw, draw + 86400000);
  }
});

test("夏冬令时切换时同一期不会跳号，春季不生成不足 210 秒的末期", () => {
  const ca = {
    code: "pc28",
    zone: "America/Los_Angeles",
    mode: "reference",
    enabled: 1,
    start: "04:29:30",
    end: "03:56:30",
    cycleSeconds: 210,
    seconds: 30,
  };
  for (const stamp of ["2026-03-08T10:00:00Z", "2026-11-01T09:00:00Z"]) {
    const at = Date.parse(stamp);
    assert.equal(
      operatingWindow(ca, at - 1).start,
      operatingWindow(ca, at).start,
    );
  }
  const spring = Date.parse("2026-03-08T11:29:30Z");
  assert.equal(cycleAt(ca, spring - 1).phase, "非运营时段");
  assert.equal(cycleAt(ca, spring).draw, spring + 210000);
});
