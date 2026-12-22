const key = "cq3d-home-notice-at";
const interval = 20 * 60 * 1000;
let fallback: number | null = null;

/** 同一浏览器只记录上一次实际展示的时间，损坏或未来时间不能永久屏蔽公告。 */
export function noticeDue(now = Date.now()) {
  if (fallback !== null && now >= fallback && now - fallback < interval)
    return false;
  let value: number | null = null;
  try {
    const stored = localStorage.getItem(key);
    if (stored !== null) value = Number(stored);
  } catch {
    // 浏览器禁止持久化时，在本次页面会话内仍限制频率。
  }
  return (
    value === null ||
    !Number.isFinite(value) ||
    value > now ||
    now - value >= interval
  );
}

/** 在多标签页之间串行判断，只有首页确实打开公告时才开始计时。 */
export function showHomeNotice(open: () => boolean) {
  function attempt() {
    if (!noticeDue() || !open()) return;
    const at = Date.now();
    try {
      localStorage.setItem(key, String(at));
    } catch {
      fallback = at;
    }
  }
  if (navigator.locks)
    return navigator.locks.request(key, attempt).catch(attempt);
  attempt();
}
