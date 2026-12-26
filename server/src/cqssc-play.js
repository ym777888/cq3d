import { shape } from "./three-utils.js";

const positions = [..."一二三四五"].map((n) => "第" + n + "球");
const hands = ["五条", "四条", "葫芦", "顺子", "三条", "两对", "一对", "散号"];
const group = (play, choices) =>
  choices.map((choice) => ({ play, choice, label: play + " " + choice }));
/** 时时彩的独立目录只定义玩法，不推断或复用其他彩种的赔率。 */
export const sscCatalog = [
  ...positions.flatMap((play) => group(play, [..."0123456789大小单双"])),
  ...group("斗牛", [
    ...[..."123456789"].map((v) => "牛" + v),
    "牛牛",
    "没牛",
    "牛大",
    "牛小",
    "牛单",
    "牛双",
  ]),
  ...group("梭哈", hands),
  ...["前三", "中三", "后三"].flatMap((play) =>
    group(play, ["豹子", "顺子", "对子", "半顺", "杂六"]),
  ),
  ...group("总和/龙虎", [
    "总和大",
    "总和小",
    "总和单",
    "总和双",
    "龙",
    "虎",
    "和",
  ]),
];

/** 任意三球凑整十时，余下两球的点数与五球总和同余。 */
function bull(balls, sum) {
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 4; j++)
      for (let k = j + 1; k < 5; k++)
        if ((balls[i] + balls[j] + balls[k]) % 10 === 0) return sum % 10 || 10;
  return 0;
}

/** 梭哈只认开出顺序连续递增，9 后接 0，不对号码排序。 */
function hand(balls) {
  const counts = [...new Set(balls)]
    .map((n) => balls.filter((v) => v === n).length)
    .sort((a, b) => b - a)
    .join("");
  if (counts === "11111")
    return balls.every((n, i) => n === (balls[0] + i) % 10) ? "顺子" : "散号";
  return {
    5: "五条",
    41: "四条",
    32: "葫芦",
    311: "三条",
    221: "两对",
    2111: "一对",
  }[counts];
}

/** 仅用五位原始号码判奖，前三、中三、后三球按原始位置分别判型，没牛时不派牛的大小单双。 */
export function sscWinners(digits) {
  if (typeof digits !== "string" || !/^\d{5}$/.test(digits))
    throw Error("开奖数字无效");
  const balls = Array.from(digits, Number),
    sum = balls.reduce((a, b) => a + b),
    n = bull(balls, sum);
  const out = new Set([
    "斗牛/" + (n === 10 ? "牛牛" : n ? "牛" + n : "没牛"),
    "梭哈/" + hand(balls),
    "前三/" + shape(balls.slice(0, 3)),
    "中三/" + shape(balls.slice(1, 4)),
    "后三/" + shape(balls.slice(2)),
    "总和/龙虎/总和" + (sum >= 23 ? "大" : "小"),
    "总和/龙虎/总和" + (sum % 2 ? "单" : "双"),
    "总和/龙虎/" +
      (balls[0] === balls[4] ? "和" : balls[0] > balls[4] ? "龙" : "虎"),
  ]);
  if (n) {
    out.add(n >= 6 ? "斗牛/牛大" : "斗牛/牛小");
    out.add(n % 2 ? "斗牛/牛单" : "斗牛/牛双");
  }
  balls.forEach((v, i) => {
    for (const x of [v, v >= 5 ? "大" : "小", v % 2 ? "单" : "双"])
      out.add(positions[i] + "/" + x);
  });
  return out;
}
