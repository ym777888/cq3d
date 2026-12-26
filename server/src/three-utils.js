/** 只负责格式校验和拆位，保留前导零及原始顺序。 */
export function parseThree(result) {
  if (typeof result !== "string" || !/^\d{3}$/.test(result))
    throw Error("开奖数字无效");
  return Array.from(result, Number);
}

/** 按玩法生成独立选项，订单键与会员端选择标签保持一致。 */
export function group(play, choices) {
  return choices.map((choice) => ({
    play,
    choice,
    label: play + " " + choice,
  }));
}

/** 单个球位的数字、大小和单双。大小分界由具体彩种指定。 */
export function positionKeys(play, n, largeFrom) {
  return [n, n >= largeFrom ? "大" : "小", n % 2 ? "单" : "双"].map(
    (choice) => play + "/" + choice,
  );
}

/** 三连互斥。排除重复数字后，环形相邻的边数区分顺子、半顺和杂六。 */
export function shape(balls) {
  const unique = new Set(balls);
  if (unique.size === 1) return "豹子";
  if (unique.size === 2) return "对子";
  const edges = balls.filter((n) => unique.has((n + 1) % 10)).length;
  return ["杂六", "半顺", "顺子"][edges];
}
