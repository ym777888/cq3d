import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

const traces = new AsyncLocalStorage();

/** 结构化事件按行输出，通过 JSON 转义通道报文中的换行。日志异常不能影响支付事务。 */
function write(trace, event, fields) {
  try {
    console.info(
      "[支付通道] " +
        JSON.stringify({
          time: new Date().toISOString(),
          traceId: trace.id,
          route: trace.route,
          order: trace.order,
          channel: trace.channel,
          event,
          elapsedMs: Date.now() - trace.start,
          ...fields,
        }),
    );
  } catch {
    /* 输出不可用时不重试支付。 */
  }
}

/** 连接同一次请求中的网关操作、数据库处理与最终 HTTP 结果。 */
export function tracePayment(req, res, next) {
  const trace = { id: randomUUID(), route: req.originalUrl, start: Date.now() };
  write(trace, "收到请求", { method: req.method });
  res.once("finish", () =>
    write(trace, "响应完成", { status: res.statusCode }),
  );
  res.once("close", () => {
    if (!res.writableFinished) write(trace, "连接中断", {});
  });
  traces.run(trace, next);
}

/** 只接受项目生成的通道编号和订单号，拒绝把外部任意文本写入追踪字段。 */
export function paymentEvent(event, fields = {}, order, channel) {
  const trace = traces.getStore();
  if (!trace) return;
  if (typeof order === "string" && /^[a-f0-9]{20}$/.test(order))
    trace.order = order;
  if (
    typeof channel === "string" &&
    /^(offline|wutong(?:_[a-f0-9]{16})?)$/.test(channel)
  )
    trace.channel = channel;
  write(trace, event, fields);
}

/** 记录通道失败原因，保持会员端错误响应独立。 */
export function paymentError(event, error) {
  paymentEvent(event, {
    code: error.code || error.type || error.name,
    message: error.message,
  });
}

/** 在解析前直接打印 UTF-8 正文，保留空白、换行和引号。前一行提供对应订单和请求标识。 */
export function printPaymentBody(body, status, bytes) {
  paymentEvent("通道响应原文", { status, bytes });
  try {
    console.info(body);
  } catch {
    // 日志输出失败不能改变下单结果。
  }
}

/** 仅提取常见状态便于检索，结构化日志中不再重复转义整段正文。 */
export function responseDetails(body) {
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return {
      format: !body.trim() ? "empty" : /^\s*</.test(body) ? "html/xml" : "text",
    };
  }
  const details = { format: "json" };
  for (const key of [
    "code",
    "status",
    "returncode",
    "success",
    "errcode",
    "msg",
    "message",
    "errmsg",
    "error",
  ]) {
    if (typeof data?.[key] !== "object")
      details[key === "status" ? "gatewayStatus" : key] = data?.[key];
  }
  return details;
}
