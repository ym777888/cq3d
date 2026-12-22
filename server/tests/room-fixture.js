import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { randomInt, randomUUID } from "node:crypto";
const pick = (list) => list[randomInt(list.length)];

/** 每期生成不同数量的测试账号，头像与昵称在本期内固定。 */
export function testMembers() {
  const avatars = Array.from({ length: 48 }, (_, i) => i);
  return Array.from({ length: randomInt(3, 11) }, () => ({
    key: randomUUID(),
    avatar: avatars.splice(randomInt(avatars.length), 1)[0],
    name: "***" + randomInt(100, 1000),
  }));
}
/** 只接受可覆盖整数的玩法区间。测试记录没有订单或会员主键。 */
export function testMessage(room, at) {
  const { period, open } = room.round();
  if (!open || !room.rules.length) return;
  const rule = pick(room.rules),
    lo = Math.ceil(Number(rule.min_amount)),
    hi = Math.floor(Number(rule.max_amount));
  if (
    !Number.isInteger(lo) ||
    !Number.isInteger(hi) ||
    lo < 1 ||
    hi < lo ||
    hi > 100000
  )
    return;
  return {
    ...pick(room.members),
    id: randomUUID(),
    type: "bet",
    at,
    period,
    label: [rule.play, rule.option_key].filter(Boolean).join(" "),
    cents: randomInt(lo, hi + 1) * 100,
  };
}

/** 每个彩种一条独立测试循环。只持久化管理员开启的彩种与起始时间，成员和记录仅在内存。 */
export function createRoomFixture(pool, now = Date.now, file) {
  const rooms = new Map(),
    listeners = new Map();
  // 接入应用后由彩种调度器独占时钟，测试开关不再控制期次。
  let cycles;
  function current(room) {
    if (!cycles) return { period: null, open: false };
    const c = cycles.get(room.code);
    return {
      period: c.period,
      open: c.state === "open" && now() < c.deadline,
      phase: c.phase,
    };
  }
  /** 当前期与最近三期的测试记录只在开发进程内保留，等待接口时不清空上一期。 */
  function transition(room, period) {
    if (room.period === period) return;
    if (room.period && room.messages.length) {
      room.archive.set(room.period, room.messages);
      while (room.archive.size > 3)
        room.archive.delete(room.archive.keys().next().value);
    }
    room.period = period;
    room.members = testMembers();
    room.messages = room.archive.get(period) ?? [];
    room.archive.delete(period);
    broadcast(room.code, snapshot(room));
  }
  function onCycle(code, cycle) {
    const r = rooms.get(code);
    if (!r) return;
    transition(r, cycle.period);
    r.version++;
    clearTimeout(r.timer);
    if (cycle.state === "open")
      r.timer = setTimeout(() => advance(r), randomInt(300, 1001));
  }
  function bindCycles(source) {
    cycles = source;
    for (const code of rooms.keys()) onCycle(code, cycles.get(code));
  }
  function broadcast(code, feed) {
    for (const send of listeners.get(code) || []) send(feed);
  }
  function snapshot(room) {
    return {
      enabled: true,
      messages: [...room.archive.values()].flat().concat(room.messages),
    };
  }
  /** 关闭后即使旧的限额查询才返回，也不能发出消息或重启循环。 */
  async function advance(room) {
    const { code } = room;
    const version = room.version;
    try {
      const [configured] = await pool.execute(
        "SELECT play,option_key,min_amount,max_amount,enabled FROM play_rules WHERE game=?",
        [code],
      );
      if (rooms.get(code) !== room || version !== room.version) return;
      room.rules = configured.length
        ? configured.filter((r) => r.enabled)
        : room.fallback;
      const at = now(),
        round = current(room);
      transition(room, round.period);
      const message = testMessage(room, at);
      if (message) {
        room.messages.push(message);
        if (room.messages.length > 100) room.messages.shift();
        broadcast(code, { message });
      }
    } catch {
      console.error("测试房间玩法读取失败");
    } finally {
      if (
        rooms.get(code) === room &&
        version === room.version &&
        current(room).open
      )
        room.timer = setTimeout(() => advance(room), randomInt(1200, 5201));
    }
  }
  function start(code, at) {
    const options =
      code === "pc28"
        ? ["大", "小", "单", "双", "和值 10", "和值 15"]
        : ["百大", "十小", "个单", "个双", "直选 358"];
    const room = {
      code,
      start: at,
      version: 0,
      round: () => current(room),
      period: null,
      members: testMembers(),
      messages: [],
      archive: new Map(),
      fallback: options.map((play) => ({
        play,
        min_amount: 1,
        max_amount: 100,
      })),
    };
    rooms.set(code, room);
    room.period = current(room).period;
    if (current(room).open)
      room.timer = setTimeout(() => advance(room), randomInt(300, 1001));
    broadcast(code, snapshot(room));
  }
  if (file && existsSync(file)) {
    for (const [code, at] of Object.entries(
      JSON.parse(readFileSync(file, "utf8")),
    )) {
      if (/^[a-z0-9]{1,16}$/.test(code) && Number.isSafeInteger(at) && at >= 0)
        start(code, Math.min(now(), at));
    }
  }
  /** 幂等设置。开关落盘成功后才切换运行状态，避免自动重启时还原旧值。 */
  function set(code, enabled) {
    if (rooms.has(code) === enabled) return;
    const at = now();
    if (file) {
      const saved = Object.fromEntries(
        [...rooms].map(([id, r]) => [id, r.start]),
      );
      if (enabled) saved[code] = at;
      else delete saved[code];
      const temp = file + ".tmp.local";
      writeFileSync(temp, JSON.stringify(saved));
      renameSync(temp, file);
    }
    if (enabled) start(code, at);
    else {
      clearTimeout(rooms.get(code).timer);
      rooms.delete(code);
      broadcast(code, { enabled: false, messages: [] });
    }
  }
  function subscribe(code, send) {
    if (!listeners.has(code)) listeners.set(code, new Set());
    const group = listeners.get(code);
    group.add(send);
    if (rooms.has(code)) send(snapshot(rooms.get(code)));
    return () => group.delete(send);
  }
  function status(code) {
    const r = rooms.get(code);
    return r
      ? {
          enabled: true,
          ...current(r),
          players: r.period ? r.members.length : 0,
        }
      : { enabled: false };
  }
  function close() {
    for (const r of rooms.values()) clearTimeout(r.timer);
    rooms.clear();
    listeners.clear();
  }
  return { subscribe, set, status, close, bindCycles, onCycle };
}
