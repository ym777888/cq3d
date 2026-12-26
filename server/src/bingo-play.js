import { group, parseThree, positionKeys, shape } from "./three-utils.js";

const positions = ["第一球", "第二球", "第三球"];
const digits = [..."0123456789"];

/** 宾果28(3D) 的玩法目录。展示和受注都使用本彩种的价格与限额。 */
export const bingoCatalog = [
  ...positions.flatMap((play) => group(play, [...digits, ..."大小单双"])),
  ...group("独胆", digits),
  ...group("跨度", digits),
  ...group("总和/龙虎", [
    "总和大",
    "总和小",
    "总和单",
    "总和双",
    "龙",
    "虎",
    "和",
  ]),
  ...group("3连", ["豹子", "顺子", "对子", "半顺", "杂六"]),
];

/** 宾果28(3D) 按原始三球判奖。独胆使用集合去重，同一数字只派一次。 */
export function bingoWinners(result) {
  const balls = parseThree(result),
    [a, b, c] = balls,
    sum = a + b + c;
  const keys = new Set([
    "跨度/" + (Math.max(...balls) - Math.min(...balls)),
    "总和/龙虎/总和" + (sum >= 14 ? "大" : "小"),
    "总和/龙虎/总和" + (sum % 2 ? "单" : "双"),
    "总和/龙虎/" + (a === c ? "和" : a > c ? "龙" : "虎"),
    "3连/" + shape(balls),
  ]);
  balls.forEach((n, i) => {
    keys.add("独胆/" + n);
    for (const key of positionKeys(positions[i], n, 5)) keys.add(key);
  });
  return keys;
}
