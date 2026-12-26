/** 按已确认的游戏规则排期。运营窗口起点比首期开奖提前一个周期。 */
const keno = {
  source: "加拿大28 · PDT/PST",
  zone: "America/Los_Angeles",
  start: "04:29:30",
  end: "03:56:30",
  cycle: 210,
  seconds: 30,
  note: "每期 3 分 30 秒，常规日 402 期。北京时间夏令时 19:33 至次日 18:56:30 开奖，冬令时 20:33 至次日 19:56:30 开奖。",
};
export const schedules = {
  重庆时时彩: {
    source: "博易网 t=4",
    zone: "Asia/Shanghai",
    start: "00:10",
    end: "23:50",
    cycle: 1200,
    collection: {
      digits: 5,
      delay: 5,
      numbering: "date3",
      breakStart: "03:10",
      breakEnd: "07:10",
    },
    seconds: 30,
    note: "每日 59 期，每 20 分钟一期。001–009 期 00:30 至 03:10 开奖，010–059 期 07:30 至 23:50 开奖。03:10 至 07:10 休市，期号为年月日加三位序号。",
  },
  加拿大PC28: keno,
  "加拿大28(3D)": keno,
  "宾果28(3D)": {
    source: "宾果28",
    zone: "Asia/Taipei",
    start: "07:00",
    end: "23:55",
    cycle: 300,
    seconds: 30,
    note: "07:05 首期开奖，23:55 末期开奖，每期 5 分钟，每日 203 期。",
  },
  福彩3D: {
    source: "福彩3D",
    zone: "Asia/Shanghai",
    start: "21:15",
    end: "21:15",
    cycle: 86400,
    seconds: 1800,
    note: "每日一期，21:15 开奖。默认 20:45 封盘。",
  },
  体彩排列3: {
    source: "体彩排列3",
    zone: "Asia/Shanghai",
    start: "21:25",
    end: "21:25",
    cycle: 86400,
    seconds: 1500,
    note: "每日一期，21:25 开奖。默认 21:00 封盘。",
  },
};
export const zones = {
  "Asia/Shanghai": "北京时间",
  "Asia/Taipei": "台北时间",
  "America/Los_Angeles": "太平洋时间",
  "America/Vancouver": "温哥华时间",
  UTC: "世界时",
};
export const modes = {
  pending: "待确认",
  reference: "跟随游戏规则",
  custom: "自定义",
};
/** 跟随模式每次使用内置规则值，防止旧缓存锁死旧版日程。 */
export function scheduleFor(game, mode = "reference") {
  if (!Object.hasOwn(schedules, game)) {
    if (mode === "reference") throw Error("该彩种暂无内置时段，请选择自定义");
    return { mode, start: "", end: "", zone: "Asia/Shanghai" };
  }
  const { start, end, zone } = schedules[game];
  return { mode, start, end, zone };
}
/** 校验本地覆盖设置，禁止用同一时刻隐式表示全天。 */
export function normalizeSchedule(game, value) {
  if (!value || !Object.hasOwn(modes, value.mode))
    throw Error("请选择时段模式");
  if (value.mode !== "custom") return scheduleFor(game, value.mode);
  const { start, end, zone } = value;
  if (
    !Object.hasOwn(zones, zone) ||
    ![start, end].every((t) => /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(t))
  )
    throw Error("请填写有效的时区、开始和结束时间");
  if (start.padEnd(8, ":00") === end.padEnd(8, ":00"))
    throw Error("开始和结束时间不能相同");
  return { mode: "custom", start, end, zone };
}
/** 为旧版记录补齐时段，异常缓存不自动开放。 */
export function restoreSchedules(rows) {
  for (const row of rows) {
    try {
      row.schedule =
        row.schedule === undefined
          ? scheduleFor(row.game)
          : normalizeSchedule(row.game, row.schedule);
    } catch {
      row.schedule = scheduleFor(row.game, "pending");
    }
  }
}
/** 标明跨日窗口。 */
export function describeHours({ start, end }) {
  if (!start || !end) return "待配置";
  if (start === end) return "每日 " + end + " 开奖";
  return start + " – " + (end < start ? "次日 " : "") + end;
}
/** 兼容尚未同步 BC 省 2026 年永久 UTC−7 规则的浏览器时区数据库。 */
export function localClock(zone, now) {
  const timeZone =
    zone === "America/Vancouver" && now >= Date.parse("2026-03-08T10:00:00Z")
      ? "Etc/GMT+7"
      : zone;
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    date: [values.year, values.month, values.day].join("-"),
    second: values.second,
    time: values.hour + ":" + values.minute,
  };
}
/** 按当地日期处理整日休市，日常窗口含开始、不含结束。 */
export function operatingState(row, now) {
  if (row.status !== "启用") return "已停用";
  const { mode, zone, start, end } = row.schedule;
  if (mode === "pending") return "待确认";
  const clock = localClock(zone, now);
  const time = clock.time + ":" + clock.second;
  const { date } = localClock("Asia/Shanghai", now);
  if (
    ["福彩3D", "体彩排列3"].includes(row.game) &&
    ((date >= "2026-02-14" && date <= "2026-02-23") ||
      (date >= "2026-10-01" && date <= "2026-10-04"))
  )
    return "休市";
  const rest =
    row.collection ??
    (mode === "reference" ? schedules[row.game]?.collection : null);
  if (rest?.breakStart && time >= rest.breakStart && time < rest.breakEnd)
    return "休市";
  if (start === end) {
    const [h, m] = start.split(":").map(Number);
    const remaining =
      ((h * 60 + m) * 60000 - ((now + 28800000) % 86400000) + 86400000) %
      86400000;
    return remaining > 0 &&
      remaining <= (row.seconds ?? schedules[row.game]?.seconds) * 1000
      ? "封盘待开奖"
      : "运营中";
  }
  const active =
    start < end ? time >= start && time < end : time >= start || time < end;
  return active ? "运营中" : "非运营时段";
}
