import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import { check, rows } from "./core.js";
import { trialResult } from "./byw.js";

const saved = "已加密保存";
const trial =
  /^https:\/\/api\.byw\.bet\/test\?token=\{token\}&t=\d+&(?:limit=\d+&nexttime=1&p=json|nexttime=1&p=json&date=\{date\})$/;

/** 旧模板没有实际凭据。自定义接口连路径都可能含密钥，列表不回传原文。 */
export function apiSummary(value) {
  return !value || trial.test(value) ? value || "" : saved;
}

function key() {
  const bytes = Buffer.from(process.env.DRAW_API_KEY || "", "base64");
  check(bytes.length === 32, "服务端需要配置接口加密密钥 DRAW_API_KEY", 503);
  return bytes;
}

/** 保存原始 URL 字节，避免参数重新排序或转义破坏供应商签名。 */
export function sealApi(game, mode, input) {
  if (input === undefined || input === saved) return null;
  check(typeof input === "string", "请填写接口地址");
  const value = input.trim();
  if (!value || trial.test(value)) return value;
  check(
    Buffer.byteLength(value) <= 32000 &&
      /^https?:\/\//i.test(value) &&
      URL.canParse(value) &&
      !/[\r\n]/.test(value),
    "请填写完整的 HTTP 或 HTTPS 接口地址",
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(game + "/" + mode));
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return (
    "v1:" +
    Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64")
  );
}

/** 仅在出站查询或管理员编辑单个彩种时解密。密文绑定彩种和查询类型，避免跨字段误用。 */
export function openApi(game, mode, value) {
  if (!value.startsWith("v1:")) return value;
  const bytes = Buffer.from(value.slice(3), "base64");
  const secret = key();
  try {
    const cipher = createDecipheriv(
      "aes-256-gcm",
      secret,
      bytes.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(game + "/" + mode));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([
      cipher.update(bytes.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  } catch {
    check(false, "无法解密接口地址，请核对服务端密钥", 503);
  }
}

/** 出站仅连接已核验的公网地址，不使用代理、二次 DNS 解析或重定向。 */
export function publicAddress(address) {
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  if (ip.kind() === "ipv6")
    return (
      ip.match(ipaddr.parse("2000::"), 3) &&
      !ip.match(ipaddr.parse("2001::"), 23)
    );
  return !ip.match(ipaddr.parse("192.0.0.0"), 24);
}

export async function readApi(url) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true });
  check(
    addresses.length && addresses.every((a) => publicAddress(a.address)),
    "查询仅允许公网接口",
    400,
  );
  const target = addresses.find((a) => a.family === 4) ?? addresses[0];
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.get(
      url,
      {
        agent: false,
        family: target.family,
        lookup: (_host, _options, done) =>
          done(null, target.address, target.family),
        signal: AbortSignal.timeout(8000),
        headers: { Accept: "*/*" },
      },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy();
          reject(new Error());
          return;
        }
        const chunks = [];
        let length = 0;
        res.on("error", reject);
        res.on("data", (chunk) => {
          length += chunk.length;
          if (length > 1024 * 1024) {
            res.destroy(new Error());
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      },
    );
    req.on("error", reject);
  });
}

/** 仅支持显式日期占位符，保留普通参数值。旧试用凭据不能发送给正式接口。 */
export function endpoint(template, date) {
  const value = date
    ? template
        .replaceAll("{date}", date)
        .replaceAll(
          "{YYYY-MM-DD}",
          date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6),
        )
    : template;
  if (trial.test(template)) {
    check(process.env.BYW_TRIAL_TOKEN, "服务端未配置博易网试用 Token", 503);
    return new URL(
      value.replace("{token}", encodeURIComponent(process.env.BYW_TRIAL_TOKEN)),
    );
  }
  const url = new URL(value);
  check(["http:", "https:"].includes(url.protocol), "仅支持 HTTP 和 HTTPS");
  return url;
}

let nextTrial = 0;
/** 管理员查询只读预览，未知厂商响应不作开奖解析，更不自动入账。 */
export async function queryDraw(pool, { game, mode, date }) {
  check(
    typeof game === "string" && ["latest", "date"].includes(mode),
    "无效的查询方式",
  );
  if (mode === "date") {
    check(typeof date === "string" && /^\d{8}$/.test(date), "日期格式无效");
    const day = new Date(
      date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6),
    );
    check(
      Number.isFinite(+day) &&
        day.toISOString().slice(0, 10).replaceAll("-", "") === date,
      "日期无效",
    );
  }
  const [g] = await rows(
    pool,
    "SELECT latest_draw_api,dated_draw_api FROM games WHERE game=?",
    [game],
  );
  const value = mode === "date" ? g?.dated_draw_api : g?.latest_draw_api;
  check(value, "请先保存开奖接口地址");
  const template = openApi(game, mode, value);
  const url = endpoint(template, mode === "date" ? date : null);
  const isTrial = url.hostname === "api.byw.bet" && url.pathname === "/test";
  if (isTrial) {
    check(Date.now() >= nextTrial, "试用接口请间隔 5 秒后查询", 429);
    nextTrial = Date.now() + 5000;
  }
  let body;
  try {
    body = await readApi(url);
  } catch (e) {
    if (e.http) throw e;
    check(false, "请求开奖接口失败，请检查地址、权限和网络", 502);
  }
  return preview(
    body,
    game,
    mode === "date" ? date : null,
    trial.test(template),
    isTrial,
  );
}

/** 自定义响应按文本显示，避免执行外部 HTML 或脚本。 */
export function preview(body, game, date, legacy, isTrial) {
  let data;
  try {
    data = JSON.parse(body);
  } catch {}
  if (legacy) return { ...trialResult(data, game, date), trial: true };
  return {
    trial: isTrial,
    raw: data === undefined ? body : JSON.stringify(data, null, 2),
  };
}

/** 仅供管理员编辑单个彩种时回填，保留已保存的占位符，不注入环境凭据。 */
export async function editDrawApis(pool, game) {
  check(
    typeof game === "string" && game.length > 0 && game.length <= 16,
    "无效的彩种",
  );
  const [g] = await rows(
    pool,
    "SELECT game,latest_draw_api,dated_draw_api FROM games WHERE game=?",
    [game],
  );
  check(g, "彩种不存在", 404);
  return {
    latestDrawApi: openApi(g.game, "latest", g.latest_draw_api ?? ""),
    datedDrawApi: openApi(g.game, "date", g.dated_draw_api ?? ""),
  };
}
