import { lotteryReader } from "./lottery-runtime.js";
import { WebSocketServer, WebSocket } from "ws";
import { parse } from "cookie";
import { activeSession, digest, rows, token } from "./core.js";
import { roomHistory, roomKey } from "./room.js";

/** 单进程按彩种广播。序号在读取 HTTP 快照前取得，重叠部分由客户端按稳定编号去重。 */
export function createLiveRooms(pool, now, fixture) {
  const epoch = token(),
    rooms = new Map(),
    wss = new WebSocketServer({
      noServer: true,
      maxPayload: 1024,
      perMessageDeflate: false,
    });
  function channel(game, code) {
    if (!rooms.has(game))
      rooms.set(game, {
        code,
        seq: 0,
        clients: new Set(),
        log: [],
        bytes: 0,
        last: null,
      });
    return rooms.get(game);
  }
  function send(ws, text) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 256 * 1024) return ws.terminate();
    ws.send(text);
  }
  /** 事件只序列化一次，每个房间限制补发记录数量及总大小。 */
  function publish(game, patch) {
    const room = rooms.get(game);
    if (!room) return;
    const seq = ++room.seq,
      text = JSON.stringify({ game, seq, ...patch }),
      size = Buffer.byteLength(text);
    room.log.push({ seq, text, size });
    room.bytes += size;
    while (room.log.length > 512 || room.bytes > 1024 * 1024)
      room.bytes -= room.log.shift().size;
    for (const ws of room.clients) send(ws, text);
  }
  function cursor(game, code) {
    return { epoch, seq: channel(game, code).seq };
  }
  // 只消费开奖进程快照，HTTP 的启动、重载和关闭不会改变排期或触发采集。
  const cycles = lotteryReader(
    pool,
    now,
    (g, cycle) => {
      fixture?.onCycle(g.code, cycle);
      const r = rooms.get(g.title);
      if (r) void refreshRoom(g.title, r);
    },
    (changed) => {
      // 开奖和最后一笔派奖可能分属不同快照，结算后再刷新在线房间的榜单。
      advance();
      for (const ws of wss.clients)
        if (ws.user && changed.has(String(ws.user.id)))
          send(ws, '{"settled":true}');
    },
    refreshGame,
  );
  fixture?.bindCycles(cycles);
  async function refreshRoom(game, r) {
    if (r.loading) {
      r.retry = true;
      return;
    }
    r.loading = true;
    try {
      const cycle = cycles.get(r.code);
      const data = await roomHistory(pool, r.code, cycle, now());
      if (cycle !== cycles.get(r.code)) return;
      const signature = JSON.stringify(data);
      if (r.last !== signature) {
        r.last = signature;
        publish(game, { ...data, replace: true, now: now() });
      }
    } catch {
      console.error("房间开奖查询失败");
    } finally {
      r.loading = false;
      if (r.retry) {
        r.retry = false;
        void refreshRoom(game, r);
      }
    }
  }
  /** 仅在受理事务提交后刷新对应房间，不将未提交的动作广播给会员。 */
  function refreshGame(code) {
    for (const [title, r] of rooms)
      if (r.code === code && r.clients.size) void refreshRoom(title, r);
  }
  function advance() {
    for (const [game, r] of rooms)
      if (r.clients.size) void refreshRoom(game, r);
  }
  function detach(ws) {
    ws.leaveTest?.();
    ws.leaveTest = null;
    ws.room?.clients.delete(ws);
    ws.room = null;
  }
  function connect(ws, user, key, local) {
    ws.user = user;
    ws.key = key;
    ws.alive = true;
    ws.on("error", () => ws.terminate());
    ws.on("close", () => detach(ws));
    ws.on("pong", () => {
      ws.alive = true;
    });
    let window = Date.now(),
      count = 0;
    ws.on("message", (raw, binary) => {
      if (Date.now() - window > 10000) {
        window = Date.now();
        count = 0;
      }
      if (binary || ++count > 30) return ws.close(1008);
      let sub;
      try {
        sub = JSON.parse(raw.toString());
      } catch {
        return ws.close(1008);
      }
      detach(ws);
      if (sub?.type === "leave") return;
      const r = rooms.get(sub?.game);
      if (sub?.type !== "subscribe" || !Number.isSafeInteger(sub.seq))
        return ws.close(1008);
      // 进程重启、账号切换或历史已淘汰时重新取受保护的快照。
      if (
        !r ||
        sub.epoch !== epoch ||
        sub.self !== roomKey(sub.game, user.id) ||
        sub.seq < r.seq - r.log.length ||
        sub.seq > r.seq
      )
        return send(ws, JSON.stringify({ game: sub.game, reset: true }));
      ws.room = r;
      r.clients.add(ws);
      // 首位订阅者的 HTTP 快照与 WebSocket 就绪之间可能恰好完成结算。
      if (r.clients.size === 1) void refreshRoom(sub.game, r);
      for (const item of r.log) if (item.seq > sub.seq) send(ws, item.text);
      send(
        ws,
        JSON.stringify({
          game: sub.game,
          ready: true,
          seq: r.seq,
          now: now(),
        }),
      );
      // 仅向已鉴权且完成正式订阅的会员推送模拟动态，不占用正式广播序号。
      if (
        fixture &&
        (process.env.NODE_ENV === "production" ||
          (local && process.env.NODE_ENV === "development"))
      ) {
        ws.leaveTest = fixture.subscribe(r.code, (feed) =>
          send(ws, JSON.stringify({ game: sub.game, feed })),
        );
      }
    });
  }
  /** 同源升级，沿用 HttpOnly 会员会话，不从 URL 或消息读取用户身份。 */
  async function upgrade(req, socket, head) {
    const reject = () =>
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.on("error", () => socket.destroy());
    const origin = req.headers.origin,
      host = req.headers.host;
    if (
      req.url !== "/api/room/live" ||
      !host ||
      !(
        origin === "https://" + host ||
        (process.env.NODE_ENV !== "production" && origin === "http://" + host)
      )
    )
      return reject();
    const value = parse(req.headers.cookie || "").cq3d_member;
    if (!value) return reject();
    const key = digest(value);
    try {
      const [user] = await rows(
        pool,
        `SELECT m.id,m.login FROM auth_sessions s JOIN members m ON s.member_id=m.id WHERE digest=? AND ${activeSession} AND m.state='active'`,
        [key],
      );
      if (!user || socket.destroyed) return reject();
      const local =
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          socket.remoteAddress,
        ) &&
        ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
      wss.handleUpgrade(req, socket, head, (ws) =>
        connect(ws, user, key, local),
      );
    } catch {
      socket.destroy();
    }
  }
  /** 每次心跳批量核验会话，防止已过期或禁用的账号长期收取广播。 */
  async function heartbeat() {
    const clients = [...wss.clients];
    for (const ws of clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
      send(ws, '{"heartbeat":true}');
    }
    for (let i = 0; i < clients.length; i += 500) {
      const group = clients.slice(i, i + 500);
      try {
        const [valid] = await pool.query(
          `SELECT digest FROM auth_sessions s JOIN members m ON m.id=s.member_id WHERE digest IN (?) AND ${activeSession} AND m.state='active'`,
          [group.map((ws) => ws.key)],
        );
        const allowed = new Set(valid.map((v) => v.digest.toString("hex")));
        for (const ws of group)
          if (!allowed.has(ws.key.toString("hex"))) ws.close(4401);
      } catch {
        for (const ws of group) ws.terminate();
      }
    }
  }
  function revoke(key, login) {
    for (const ws of wss.clients)
      if (login ? ws.user.login === login : ws.key.equals(key)) ws.close(4401);
  }
  /** HTTP 和 WebSocket 共享端口及生命周期。 */
  function attach(server) {
    server.on("upgrade", upgrade);
    const step = () =>
      cycles
        .tick()
        .catch((e) => console.error("开奖快照读取失败", e.code || e.name));
    void step();
    const scheduler = setInterval(step, 1000);
    const clock = setInterval(advance, 10000),
      ping = setInterval(heartbeat, 30000);
    server.once("close", () => {
      clearInterval(clock);
      clearInterval(scheduler);
      clearInterval(ping);
      fixture?.close();
      wss.close();
    });
  }
  /** 房间内按会员去重，跨房总数再去重。未订阅、已关闭及测试角色均不计入。 */
  function online() {
    const all = new Set(),
      byGame = {};
    for (const room of rooms.values()) {
      const ids = new Set();
      for (const ws of room.clients) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        ids.add(ws.user.id);
        all.add(ws.user.id);
      }
      byGame[room.code] = ids.size;
    }
    return { total: all.size, byGame };
  }
  return {
    attach,
    cursor,
    publish,
    revoke,
    cycles,
    online,
    refreshGame,
  };
}
