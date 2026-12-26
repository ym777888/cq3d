import { printPaymentBody, responseDetails } from "../src/payment-log.js";
import test from "node:test";
import assert from "node:assert/strict";
import { paymentLink } from "../src/wutong.js";
import { postPayment } from "../src/payment-gateway.js";

const gateway = "https://merchant.example/custom/submit";
const url = "https://cashier.example/p?q=%2F&n=1";
const parse = (data) =>
  paymentLink(gateway, { status: 200, body: JSON.stringify(data) });

test("纯文本支付地址只去掉首尾空白，拒绝错误状态和夹杂其他内容的响应", () => {
  assert.equal(
    paymentLink(gateway, { status: 200, body: "\uFEFF " + url + "\r\n" }),
    url,
  );
  for (const body of [
    "错误 " + url,
    url + "\n" + url,
    "https://127.0.0.1/pay",
    "https://user:pass@example.com/",
    "javascript:alert(1)",
  ]) {
    assert.throws(() => paymentLink(gateway, { status: 200, body }), {
      http: 502,
    });
  }
  assert.throws(() => paymentLink(gateway, { status: 500, body: url }), {
    http: 502,
  });
});

test("支付链接兼容顶层、嵌套 JSON 和 HTTP 相对跳转", () => {
  for (const data of [
    { url },
    { payurl: url },
    { payUrl: url },
    { result: "success", url },
    { data: url },
    { result: { payment_url: url } },
    { data: { redirectUrl: url } },
  ])
    assert.equal(parse(data), url);
  assert.equal(
    paymentLink(gateway, { status: 303, location: "/checkout" }),
    "https://merchant.example/checkout",
  );
});

test("支付下单拒绝不安全的出站地址、错误响应和非网页链接", async () => {
  await assert.rejects(postPayment("http://127.0.0.1/pay", {}), { http: 502 });
  for (const data of [
    { code: 500, url },
    { success: false, url },
    { status: "error", url },
    { url: "javascript:alert(1)" },
    { url: "https://127.0.0.1/" },
    { url: "https://x@y.example/" },
    {},
  ])
    assert.throws(() => parse(data), { http: 502 });
  assert.throws(
    () =>
      paymentLink(gateway, {
        status: 200,
        body: "<script>location.href='/'</script>",
      }),
    { http: 502 },
  );
  assert.throws(
    () => paymentLink(gateway, { status: 302, location: "file:///tmp/a" }),
    { http: 502 },
  );
});

test("支付日志原样保留响应正文，通道字段不能覆盖 HTTP 状态或追踪信息", (t) => {
  const output = t.mock.method(console, "info", () => {});
  for (const body of [
    "<html>private</html>",
    "error\nline2",
    JSON.stringify({
      status: "failed",
      traceId: "other",
      message: "签名错误 private",
      data: { url, token: "private" },
    }),
  ]) {
    const details = responseDetails(body);
    printPaymentBody(body, 200, Buffer.byteLength(body));
    assert.deepEqual(output.mock.calls.at(-1).arguments, [body]);
    assert.equal(details.body, undefined);
    assert.equal(details.traceId, undefined);
    assert.equal(details.status, undefined);
  }
});
