import { check } from "./core.js";
export const ids = {
  cqssc: "4",
  pc28: "130",
  ca3d: "130",
  bingo: "136",
  fc3d: "21",
  pl3: "25",
};

/** 试用数据可能被改号，仅投影字段给管理员预览，禁止作为正式开奖写入。 */
export function trialResult(data, game, date) {
  check(
    String(data?.type) === ids[game] &&
      Array.isArray(data.data) &&
      data.data.length <= 2000 &&
      Number(data.rows) === data.data.length,
    "试用接口未返回有效数据，请检查授权和有效期",
    502,
  );
  const records = data.data.map(({ expect, opencode, opentime }) => {
    check(
      /^\d{1,32}$/.test(String(expect)) &&
        typeof opencode === "string" &&
        (game === "cqssc" ? /^\d(,\d){4}$/ : /^\d,\d,\d$/).test(opencode) &&
        typeof opentime === "string" &&
        /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(opentime) &&
        (!date || opentime.slice(0, 10).replaceAll("-", "") === date),
      "返回期号、号码或日期不符",
      502,
    );
    return { period: String(expect), digits: opencode, time: opentime };
  });
  return {
    records,
    next:
      typeof data.nexttime === "string" &&
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(data.nexttime)
        ? data.nexttime
        : null,
  };
}
