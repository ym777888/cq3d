/** 只根据服务器时间显示倒计时，跨过截止点后等待下一份快照。 */
export function countdown(end, now) {
  if (end == null) return "—";
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  return [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
/** 监控时刻统一按北京时间显示，避免不同管理员设备时区影响核对。 */
export function clockTime(ms) {
  return ms == null
    ? "—"
    : new Date(ms + 8 * 3600000).toISOString().slice(11, 19);
}
