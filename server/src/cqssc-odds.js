import { sscCatalog } from "./cqssc-play.js";

const position = Object.fromEntries(
  [..."0123456789大小单双"].map((choice) => [
    choice,
    /^\d$/.test(choice) ? 9.88 : 1.98,
  ]),
);
const shape = { 豹子: 80, 顺子: 14, 对子: 3, 半顺: 2.5, 杂六: 2.5 };
const odds = {
  第一球: position,
  第二球: position,
  第三球: position,
  第四球: position,
  第五球: position,
  前三: shape,
  中三: shape,
  后三: shape,
  "总和/龙虎": {
    总和大: 1.98,
    总和小: 1.98,
    总和单: 1.98,
    总和双: 1.98,
    虎: 1.98,
    龙: 1.98,
    和: 9,
  },
  斗牛: {
    没牛: 2.1,
    ...Object.fromEntries([..."123456789"].map((n) => ["牛" + n, 10.88])),
    牛牛: 10.88,
    牛大: 1.99,
    牛小: 1.99,
    牛单: 1.99,
    牛双: 1.99,
  },
  梭哈: {
    五条: 99,
    四条: 99,
    葫芦: 70,
    顺子: 60,
    三条: 10.9,
    两对: 7.3,
    一对: 1.86,
    散号: 2.86,
  },
};

/** 按内部玩法键匹配核对过的参考赔率。只用于初始化，不参与运行时报价和结算。 */
export function sscPrices() {
  return sscCatalog.map(({ play, choice }) => {
    const value = odds[play]?.[choice];
    if (!Number.isFinite(value) || value <= 0)
      throw Error("缺少参考赔率 " + play + "/" + choice);
    return { play, choice, odds: value.toFixed(4) };
  });
}

/** 在调用者事务内首次写入整套报价。主键冲突直接回滚，避免覆盖管理员的修改。 */
export async function insertSscPrices(connection, game, enabled = false) {
  const values = sscPrices().map(({ play, choice, odds }) => [
    game,
    play,
    choice,
    odds,
    1,
    100000,
    enabled,
  ]);
  const [result] = await connection.query(
    "INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES ?",
    [values],
  );
  return result.affectedRows;
}
