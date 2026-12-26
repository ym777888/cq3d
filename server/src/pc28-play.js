/** 两种下单方式使用同一玩法目录。名称是输入语言，入账以现有玩法表联合主键为准。 */
const basic = [
  "极大",
  "极小",
  "红波",
  "绿波",
  "蓝波",
  "大单",
  "大双",
  "豹子",
  "顺子",
  "对子",
  "小单",
  "小双",
  "庄",
  "庄对",
  "和",
  "闲对",
  "闲",
  "大",
  "小",
  "单",
  "双",
];
export const pcCatalog = [
  ...Array.from({ length: 28 }, (_, i) => ({
    label: "和值" + i,
    play: "和值",
    choice: String(i),
  })),
  ...basic.map((label) => ({ label, play: "主势盘", choice: label })),
  ...["百", "十", "个"].flatMap((prefix, i) =>
    [..."0123456789大小单双"].map((n) => ({
      label: prefix + n,
      play: "定位",
      choice: "第" + (i + 1) + "球 " + n,
    })),
  ),
];
/** 从正式三球得到各玩法命中集合。球位保留原顺序，顺子按三个不同数字的跨度判断。 */
export function pcWinners(digits) {
  if (!/^[0-9]{3}$/.test(digits) || typeof digits !== "string")
    throw Error("开奖数字无效");
  const balls = Array.from(digits, Number),
    [a, b, c] = balls,
    sum = a + b + c;
  const side = sum < 14 ? "小" : "大",
    parity = sum % 2 ? "单" : "双";
  const main = new Set([side, parity, side + parity]);
  if (sum <= 5) main.add("极小");
  if (sum >= 22) main.add("极大");
  main.add(
    [1, 2, 7, 8, 12, 13, 18, 19, 23, 24].includes(sum)
      ? "红波"
      : [0, 5, 6, 11, 16, 17, 21, 22, 27].includes(sum)
        ? "绿波"
        : "蓝波",
  );
  main.add(a === c ? "和" : a > c ? "庄" : "闲");
  if (a === b) main.add("庄对");
  if (b === c) main.add("闲对");
  const count = new Set(balls).size;
  if (count === 1) main.add("豹子");
  else if (count === 2) main.add("对子");
  else if (Math.max(...balls) - Math.min(...balls) === 2) main.add("顺子");
  const keys = new Set([
    "和值/" + sum,
    ...Array.from(main, (v) => "主势盘/" + v),
  ]);
  balls.forEach((n, i) => {
    for (const v of [n, n >= 5 ? "大" : "小", n % 2 ? "单" : "双"])
      keys.add("定位/第" + (i + 1) + "球 " + v);
  });
  return keys;
}
