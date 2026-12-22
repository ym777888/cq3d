const pageSlot = "cq3d-admin-page";

/** 只在当前标签页保存页面凭据。它不能单独登录，也不通过跨页消息共享。 */
export function clearPageKey() {
  sessionStorage.removeItem(pageSlot);
}

/** 管理端请求同时携带浏览器会话 Cookie 和本页凭据。过时的响应不能注销新会话。 */
export async function operatorApi(op, body = {}) {
  const page = sessionStorage.getItem(pageSlot);
  const headers = { "Content-Type": "application/json", "X-CQ3D": "1" };
  if (page) headers["X-CQ3D-Page"] = page;
  const r = await fetch("/api/" + op, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, role: "operator" }),
    signal: AbortSignal.timeout(12000),
  });
  if (r.status === 401 && page === sessionStorage.getItem(pageSlot)) {
    clearPageKey();
    window.dispatchEvent(new Event("admin-expired"));
  }
  const result = await r.json().catch(() => null);
  if (!r.ok || !result)
    throw Object.assign(Error(result?.error || "请检查服务端是否启动"), {
      status: r.status,
    });
  if (op === "login") {
    if (!result.pageKey) throw Error("请更新管理端与服务端后重新登录");
    sessionStorage.setItem(pageSlot, result.pageKey);
    delete result.pageKey;
  } else if (
    (op === "logout" || (op === "session" && !result.login)) &&
    page === sessionStorage.getItem(pageSlot)
  )
    clearPageKey();
  return result;
}
