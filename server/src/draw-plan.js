import { check } from "./core.js";
const day = 86400000,
  offset = 28800000;
const midnight = (at) => Math.floor((at + offset) / day) * day - offset;
const clock = (t) => {
  const [h, m, s = 0] = t.split(":").map(Number);
  return (3600 * h + 60 * m + s) * 1000;
};
const time = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

/** 正式源、补采、保存前复核共用同一投影。接口密文不写入运行快照。 */
export const sourceFields =
  "game,enabled,official_draw_url,latest_draw_api,dated_draw_api,close_seconds,cycle_seconds cycleSeconds,hours_mode mode,hours_zone zone,opens_local AS `start`,closes_local AS `end`,draw_config collection";

/** 只接受明确的数字位数和期号协议。按北京日期重编时，各段必须容纳完整周期。 */
export function collectionConfig(value = {}, schedule) {
  check(
    value && typeof value === "object" && !Array.isArray(value),
    "采集配置无效",
  );
  const {
    type = "",
    digits = 3,
    delay = 5,
    numbering = "serial",
    breakStart = "",
    breakEnd = "",
  } = value ?? {};
  check(
    typeof type === "string" &&
      /^\d{0,10}$/.test(type) &&
      Number.isInteger(digits) &&
      digits >= 1 &&
      digits <= 16,
    "请填写有效的接口编号和 1 至 16 位号码",
  );
  check(
    Number.isInteger(delay) &&
      delay >= 0 &&
      delay <= 3600 &&
      ["serial", "date3"].includes(numbering),
    "采集延迟或期号规则无效",
  );
  check(
    typeof breakStart === "string" && typeof breakEnd === "string",
    "休市时间无效",
  );
  const result = { type, digits, delay, numbering, breakStart, breakEnd };
  if (breakStart || breakEnd || numbering === "date3") {
    const { start, end, zone, cycleSeconds } = schedule;
    check(
      ["Asia/Shanghai", "Asia/Taipei"].includes(zone) &&
        time.test(start) &&
        time.test(end) &&
        clock(start) < clock(end),
      "分段时段或每日重编需设置北京时间或台北时间的同日运营时段",
    );
    if (breakStart || breakEnd)
      check(
        time.test(breakStart) &&
          time.test(breakEnd) &&
          clock(start) < clock(breakStart) &&
          clock(breakStart) < clock(breakEnd) &&
          clock(breakEnd) < clock(end),
        "休市起止须成对填写并位于运营时段内",
      );
    const plan = dayPlan({ ...schedule, collection: result });
    check(
      plan.segments.every((v) => Number.isInteger(v.count) && v.count > 0),
      "各运营时段须为完整周期的整数倍",
    );
    if (numbering === "date3")
      check(plan.count <= 999, "日期加三位序号每日最多 999 期");
  }
  return result;
}

/** 用开盘时刻而非首期开奖时刻划分窗口，休市不占用序号。 */
export function dayPlan(g) {
  const { breakStart, breakEnd } = g.collection ?? {};
  const step = g.cycleSeconds * 1000;
  let count = 0;
  const segments = (
    breakStart
      ? [
          [g.start, breakStart],
          [breakEnd, g.end],
        ]
      : [[g.start, g.end]]
  ).map(([a, b]) => {
    const start = clock(a),
      end = clock(b),
      first = count + 1;
    const size = (end - start) / step;
    count += size;
    return { start, end, first, count: size };
  });
  return { segments, count, step };
}

/** 运营窗口按当地时间含起点，不含末期开奖时刻。 */
export function planWindow(plan, at) {
  const base = midnight(at),
    m = at - base;
  for (const segment of plan.segments)
    if (m >= segment.start && m < segment.end)
      return {
        start: base + segment.start,
        end: base + segment.end,
        first: segment.first,
      };
  return {
    phase:
      m >= plan.segments[0].start && m < plan.segments.at(-1).end
        ? "休市"
        : "非运营时段",
  };
}

/** 根据当天序号定位计划时刻，不能替代供应商给出的正式号码。 */
export function plannedPeriod(plan, at, n) {
  const seg = plan.segments.find((s) => n >= s.first && n < s.first + s.count);
  if (!Number.isInteger(n) || !seg) throw Error("期序无效");
  const base = midnight(at);
  const date = new Date(base + offset)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "");
  return {
    period: date + String(n).padStart(3, "0"),
    draw: base + seg.start + (n - seg.first + 1) * plan.step,
  };
}

/** 日期期号跨日重置，跨年也要求上一期日期真实存在。 */
export function nextPeriod(plan, period) {
  if (!/^\d{11}$/.test(period)) throw Error("日期期号无效");
  const n = +period.slice(-3);
  const at =
    Date.UTC(
      +period.slice(0, 4),
      +period.slice(4, 6) - 1,
      +period.slice(6, 8),
    ) - offset;
  if (plannedPeriod(plan, at, n).period !== period) throw Error("期号日期无效");
  return n === plan.count
    ? plannedPeriod(plan, at + day, 1)
    : plannedPeriod(plan, at, n + 1);
}

/** 不能让配置修改前发出的请求以新周期或新位数入库。 */
export function sourceSignature(g) {
  return JSON.stringify([
    g.latest_draw_api,
    g.dated_draw_api,
    g.close_seconds,
    g.cycleSeconds,
    g.mode,
    g.zone,
    g.start,
    g.end,
    g.collection,
  ]);
}
