import { test } from "node:test";
import assert from "node:assert/strict";
import { reportRange } from "../src/personal-report.js";

test("个人报表以北京时间跨天、跨年、周一及闰月为界", () => {
  const range = (key, instant = "2023-12-31T16:00:00Z") =>
    reportRange(key, Date.parse(instant)).map((t) =>
      t.toISOString().slice(0, 13),
    );
  assert.deepEqual(range("today"), ["2023-12-31T16", "2024-01-01T16"]);
  assert.deepEqual(range("yesterday"), ["2023-12-30T16", "2023-12-31T16"]);
  assert.deepEqual(range("week"), range("today"));
  assert.deepEqual(range("week", "2023-12-31T15:59:59Z"), [
    "2023-12-24T16",
    "2023-12-31T16",
  ]);
  assert.deepEqual(range("month"), range("today"));
  assert.deepEqual(range("lastMonth"), ["2023-11-30T16", "2023-12-31T16"]);
  assert.deepEqual(range("lastMonth", "2024-03-10T10:00:00Z"), [
    "2024-01-31T16",
    "2024-02-29T16",
  ]);
});
