import { api, member, syncMember } from "./session";

interface Person {
  key: string;
  name: string;
  avatar: number;
  mine?: number;
}
interface Message extends Partial<Person> {
  id: string;
  type: "bet" | "start" | "stop" | "draw" | "prepare";
  at: number;
  shownAt?: number;
  label: string;
  period: number | string;
  nums?: number[];
  cents?: number;
}
export interface Snapshot {
  testing?: boolean;
  messages: Message[];
  now: number;
  phase: string;
  period: string | number | null;
  deadline?: number | null;
  closes?: number | null;
  draw?: number | null;
  self: string;
  epoch: string;
  seq: number;
}
interface Patch {
  settled?: boolean;
  game: string;
  seq: number;
  now?: number;
  phase?: string;
  period?: string | number | null;
  deadline?: number | null;
  closes?: number | null;
  draw?: number | null;
  replace?: boolean;
  messages?: Message[];
  removed?: string;
  ready?: boolean;
  reset?: boolean;
  feed?: {
    enabled?: boolean;
    messages?: Message[];
    message?: Message;
  };
}

/** 按序号去重并合并同一 HTTP 查询窗口中的事件，只保留最近三期和最多 100 条动态。 */
export function mergeRoom(s: Snapshot, p: Patch): Snapshot {
  if (p.replace)
    return {
      ...s,
      seq: p.seq,
      messages: (p.messages || []).map((m) =>
        m.type === "bet" ? { ...m, mine: Number(m.key === s.self) } : m,
      ),
      closes: p.closes ?? null,
      draw: p.draw ?? null,
      period: p.period ?? null,
      deadline: p.deadline ?? null,
      phase: p.phase || "",
    };
  if (!p.messages?.length && !p.removed && p.period === undefined)
    return { ...s, seq: p.seq };
  const period = p.period ?? s.period;
  const byId = new Map(s.messages.map((m) => [m.id, m]));
  if (p.removed) byId.delete(p.removed);
  for (const m of p.messages || [])
    byId.set(m.id, { ...m, mine: Number(m.key === s.self) });
  const ordered = [...byId.values()]
    .filter((m) => typeof period !== "number" || Number(m.period) >= period - 2)
    .sort(
      (a, b) =>
        a.at - b.at ||
        (a.type === "bet" && b.type === "bet"
          ? a.id.length - b.id.length || a.id.localeCompare(b.id)
          : 0),
    );
  let bets = 0;
  const messages = ordered
    .reverse()
    .filter((m) => m.type !== "bet" || ++bets <= 100)
    .reverse();
  return {
    ...s,
    seq: p.seq,
    now: p.now ?? s.now,
    phase: p.phase ?? s.phase,
    period,
    messages,
  };
}

// 切换彩种时交接同一条连接。退出房间后不保留后台订阅。
let shared: WebSocket | undefined;
let cleanup: ReturnType<typeof setTimeout> | undefined;
/** 先查历史再订阅。重连沿用最后确认的序号，缓存失效时重新校验会员并取快照。 */
export function followRoom(
  game: string,
  update: (s: Snapshot, serverTime?: number) => void,
  status: (text: string) => void,
) {
  let stopped = false,
    state: Snapshot | undefined,
    failures = 0,
    ws: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout>,
    timeout: ReturnType<typeof setTimeout>;
  clearTimeout(cleanup);
  function later() {
    if (stopped) return;
    status("连接中断，正在重连");
    const delay = Math.min(15000, 500 * 2 ** Math.min(failures++, 5));
    retry = setTimeout(connect, delay + Math.random() * 500);
  }
  function guard(ms: number) {
    clearTimeout(timeout);
    timeout = setTimeout(() => ws?.close(), ms);
  }
  async function connect() {
    try {
      if (!state || failures >= 3) {
        const start = Date.now();
        state = await api<Snapshot>("room", "member", {
          account: member.value,
          game,
        });
        if (stopped) return;
        for (const m of state.messages)
          if (m.type === "bet") m.mine = Number(m.key === state.self);
        update(state, state.now + (Date.now() - start) / 2);
      }
      const socket =
        shared?.readyState === WebSocket.OPEN
          ? shared
          : new WebSocket(
              (location.protocol === "https:" ? "wss://" : "ws://") +
                location.host +
                "/api/room/live",
            );
      shared = ws = socket;
      let caughtUp = false,
        testing = false;
      let extraMessages: Message[] = [];
      /** 测试消息与真实快照分开维护，断线重连仅携带正式游标。 */
      function render(at?: number) {
        if (!state) return;
        update(
          testing
            ? {
                ...state,
                testing: true,
                messages: mergeBets(state, extraMessages),
              }
            : state,
          at,
        );
      }
      guard(12000);
      function subscribe() {
        if (!state || stopped) return;
        const { epoch, seq, self } = state;
        socket.send(
          JSON.stringify({
            type: "subscribe",
            game,
            epoch,
            seq,
            self,
          }),
        );
      }
      socket.onopen = subscribe;
      socket.onclose = (event) => {
        clearTimeout(timeout);
        if (shared === socket) shared = undefined;
        if (stopped) return;
        if (event.code === 4401) state = undefined;
        later();
      };
      socket.onmessage = (event) => {
        if (stopped || socket.readyState !== WebSocket.OPEN) return;
        guard(75000);
        const p: Patch = JSON.parse(event.data);
        // 私有通知只提示重新拉取本人账务，不向房间广播金额或会员标识。
        if (p.settled) {
          void syncMember().catch(() => {});
          return;
        }
        if (p.game !== game || !state) return;
        if (p.feed) {
          if (caughtUp) {
            if (p.feed.enabled !== undefined) testing = p.feed.enabled;
            if (p.feed.messages) extraMessages = p.feed.messages;
            if (p.feed.message)
              extraMessages = [...extraMessages, p.feed.message].slice(-400);
            render();
          }
          return;
        }
        if (p.reset) {
          state = undefined;
          socket.close();
          return;
        }
        if (!p.ready && p.seq <= state.seq) return;
        if (p.seq !== state.seq + (p.ready ? 0 : 1)) {
          socket.close();
          return;
        }
        state = mergeRoom(state, p);
        if (p.ready) {
          caughtUp = true;
          failures = 0;
          status("");
        }
        // 补发阶段只合并数据，收到 ready 后才校时，避免历史开奖触发音效。
        if (caughtUp) render(p.now);
      };
      if (socket.readyState === WebSocket.OPEN) subscribe();
    } catch {
      later();
    }
  }
  void connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(timeout);
    if (ws?.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ type: "leave" }));
    else ws?.close();
    cleanup = setTimeout(() => {
      shared?.close();
      shared = undefined;
    }, 200);
  };
}

/** 按正式时间线逐期合并本地测试记录，缺少对应开盘事件时不提前展示。 */
export function mergeBets(state: Snapshot, extra: Message[]) {
  if (!extra.length) return state.messages;
  const merged: Message[] = [];
  let i = 0;
  while (i < state.messages.length) {
    const start = state.messages[i++];
    merged.push(start);
    if (start.type !== "start") continue;
    const bets = extra.filter(
      (m) => m.period === start.period && m.type === "bet",
    );
    while (
      i < state.messages.length &&
      state.messages[i].type === "bet" &&
      state.messages[i].period === start.period
    ) {
      bets.push(state.messages[i++]);
    }
    merged.push(...bets.sort((a, b) => a.at - b.at));
  }
  return merged;
}

/**
 * 只对聊天展示限时。首次加载还原历史，后续从实际显示时刻算起，阶段之间至少 3 秒。
 * 同期多条下注无需逐条排队。原始 at 保留给开奖卡片和交易记录。
 */
export function roomTimeline() {
  let shown = new Map<string, number>(),
    first = true;
  return (messages: Message[], now: number) => {
    const visible: Message[] = [],
      next = new Map<string, number>();
    // 重连时正式历史先到，补回已展示阶段之前的测试记录不能让后面的播报消失或重新排队。
    let lastVisible = messages.length - 1;
    while (lastVisible >= 0 && !shown.has(messages[lastVisible].id))
      lastVisible--;
    let previous: Message | undefined,
      last = -Infinity,
      delay = 0;
    for (const [index, message] of messages.entries()) {
      if (message.type === "prepare") continue;
      const same =
        previous?.type === "bet" &&
        message.type === "bet" &&
        previous.period === message.period;
      const existing = shown.get(message.id);
      const due = Math.max(message.at, last + (same ? 0 : 3000));
      if (index > lastVisible && due > now) {
        delay = due - now;
        break;
      }
      const at =
        existing ?? (index < lastVisible ? message.at : first ? due : now);
      next.set(message.id, at);
      visible.push({ ...message, shownAt: at });
      previous = message;
      last = Math.max(last, at);
    }
    shown = next;
    first = false;
    return { visible, delay };
  };
}
