import {
  paymentEvent,
  paymentError,
  printPaymentBody,
  responseDetails,
} from "./payment-log.js";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { publicAddress } from "./public-address.js";
import { parsePaymentAddress } from "./payment-address.js";
import { check } from "./core.js";

/** 只向配置的公网网关发一次表单 POST，固定解析结果，不向跳转目标转发签名。 */
async function send(action, fields, signal) {
  const url = parsePaymentAddress(action, "接入网关");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await dns.lookup(host, { all: true });
  signal.throwIfAborted();
  check(
    addresses.length && addresses.every((a) => publicAddress(a.address)),
    "支付网关仅支持公网地址",
    502,
  );
  const target = addresses.find((a) => a.family === 4) ?? addresses[0];
  const body = new URLSearchParams(fields).toString();
  paymentEvent("发送表单", {
    encoding: "application/x-www-form-urlencoded",
    bytes: Buffer.byteLength(body),
    ipVersion: target.family,
    address: target.address,
    body,
  });
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: "POST",
        agent: false,
        signal,
        family: target.family,
        lookup: (_host, _options, done) =>
          done(null, target.address, target.family),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Content-Length": Buffer.byteLength(body),
          Accept: "application/json, */*",
        },
      },
      (res) => {
        const status = res.statusCode;
        res.on("error", reject);
        paymentEvent("收到响应头", {
          status,
          headers: res.rawHeaders,
          location: res.headers.location,
        });
        // 先交付跳转地址，不等待跳转页正文。正文仍在同一超时和大小限制内读取并打印。
        const redirect = status >= 300 && status < 400;
        if (redirect) {
          resolve({ status, location: res.headers.location });
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 256 * 1024)
            res.destroy(
              Object.assign(new Error("Gateway response too large"), {
                code: "RESPONSE_TOO_LARGE",
              }),
            );
          else chunks.push(chunk);
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          printPaymentBody(body, status, size);
          if (!redirect) resolve({ status, bytes: size, body });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** 限制含 DNS 在内的总等待时间，避免向会员泄露网关原始错误或请求参数。 */
export async function postPayment(action, fields) {
  const signal = AbortSignal.timeout(8000);
  try {
    const started = Date.now();
    const response = await Promise.race([
      send(action, fields, signal),
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      ),
    ]);
    paymentEvent("通道下单响应", {
      status: response.status,
      durationMs: Date.now() - started,
      bytes: response.bytes,
      location: response.location,
      ...(response.body === undefined
        ? { format: "redirect" }
        : responseDetails(response.body)),
    });
    return response;
  } catch (e) {
    paymentError(
      signal.aborted ? "通道请求超时" : "通道请求失败",
      signal.aborted ? signal.reason : e,
    );
    if (e.http) throw e;
    check(false, "支付通道请求失败，请查看充值记录后重试", 502);
  }
}
