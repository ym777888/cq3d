import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { trialResult } from "../src/byw.js";
import {
  sealApi,
  openApi,
  apiSummary,
  queryDraw,
  publicAddress,
  endpoint,
  preview,
} from "../src/draw-api.js";

test("保留正式接口的签名、日期和格式，密文不回显", () => {
  process.env.DRAW_API_KEY = randomBytes(32).toString("base64");
  const input =
    "http://example.org:8090/v2/{date}?sign=a%2Bb&tag=1&tag=2&token=abc&p=xml";
  const value = sealApi("pc28", "date", input);
  assert.equal(openApi("pc28", "date", value), input);
  assert.throws(() => openApi("pc28", "latest", value));
  assert.equal(apiSummary(value), "已加密保存");
  assert.equal(sealApi("pc28", "date", apiSummary(value)), null);
  assert.equal(sealApi("pc28", "date", ""), "");
  assert.throws(() => sealApi("pc28", "date", "file:///tmp/a"));
  assert.equal(
    endpoint(input, "20261220").href,
    input.replace("{date}", "20261220"),
  );
  assert.equal(
    endpoint("https://example.org/{YYYY-MM-DD}", "20261220").pathname,
    "/2026-12-20",
  );
  assert.equal(
    endpoint("https://example.org/?token={token}").searchParams.get("token"),
    "{token}",
  );
  assert.equal(preview("<xml/>").raw, "<xml/>");
  assert.deepEqual(JSON.parse(preview("[1,2]").raw), [1, 2]);
});
test("仅允许公开网络地址用于服务端预览", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "::1",
    "::ffff:192.168.0.1",
    "fc00::1",
  ])
    assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress("8.8.8.8"), true);
});
test("查询只返回试用记录，拒绝错误彩种、日期和期号", async () => {
  const data = {
    type: "130",
    rows: 1,
    data: [
      { expect: "123", opencode: "0,2,3", opentime: "2026-12-20 01:00:00" },
    ],
  };
  assert.equal(
    trialResult(data, "pc28", "20261220").records[0].digits,
    "0,2,3",
  );
  assert.throws(() => trialResult(data, "bingo"));
  assert.throws(() => trialResult(data, "ca3d", "20261219"));
  assert.throws(() =>
    trialResult({ ...data, data: [{ ...data.data[0], expect: "-" }] }, "ca3d"),
  );
  await assert.rejects(
    queryDraw(null, { game: "pc28", mode: "date", date: "20260230" }),
    /日期无效/,
  );
});
