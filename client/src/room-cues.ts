import type { Snapshot } from "./live-room";

/** 按校准后的服务端时钟安排两个独立倒计时，开奖结果以正式消息抵达为准。 */
export function roomCues(
  now: () => number,
  play: (cue: "countdown" | "open", offset?: number) => void,
) {
  const played = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastResult: string | undefined;
  let joinedAt: number | undefined, awaiting: string | undefined;
  function cancel() {
    clearTimeout(timer);
  }
  /** 同一期的快照可能多次推送，按期号及阶段去重，不按消息次数播放。 */
  function update(state: Snapshot) {
    cancel();
    const latest = state.messages
      .filter((m) => m.type === "draw" && m.nums)
      .at(-1);
    if (latest) {
      const id = String(latest.period);
      // 只提示本次进入后发布的结果或正在等候的那一期。正式采集延迟时仍随结果发声。
      if (
        joinedAt !== undefined &&
        id !== lastResult &&
        (id === awaiting || latest.at >= joinedAt) &&
        !played.has("open:" + id)
      ) {
        play("open");
      }
      played.add("open:" + id);
      lastResult = id;
    }
    joinedAt ??= now();
    if (played.size > 60)
      for (const key of [...played].slice(0, -30)) played.delete(key);
    const period = state.period;
    if (!period || String(period) === lastResult) return;
    awaiting = String(period);
    function schedule() {
      const at = now();
      let delay = Infinity;
      for (const phase of ["closes", "draw"] as const) {
        const end = state[phase],
          key = phase + ":" + period;
        if (!end || played.has(key) || at >= end) continue;
        const remaining = end - 3000 - at;
        if (remaining > 0) delay = Math.min(delay, remaining);
        else {
          played.add(key);
          play("countdown", -remaining);
        }
      }
      if (Number.isFinite(delay))
        timer = setTimeout(schedule, Math.ceil(delay));
    }
    schedule();
  }
  return { update, cancel };
}
