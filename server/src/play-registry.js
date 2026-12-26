import { rows } from "./core.js";
import { pcCatalog, pcWinners } from "./pc28-play.js";
import { fc3dCatalog, fc3dWinners } from "./fc3d-play.js";
import { pl3Catalog, pl3Winners } from "./pl3-play.js";
import { ca3dCatalog, ca3dWinners } from "./ca3d-play.js";
import { bingoCatalog, bingoWinners } from "./bingo-play.js";
import { sscCatalog, sscWinners } from "./cqssc-play.js";

/** 仅注册有独立受理和判奖实现的彩种。各房间分别绑定自己的目录和判奖函数。 */
const modules = new Map([
  ["pc28", { catalog: pcCatalog, winners: pcWinners }],
  ["fc3d", { catalog: fc3dCatalog, winners: fc3dWinners }],
  ["pl3", { catalog: pl3Catalog, winners: pl3Winners }],
  ["ca3d", { catalog: ca3dCatalog, winners: ca3dWinners }],
  ["bingo", { catalog: bingoCatalog, winners: bingoWinners }],
  ["cqssc", { catalog: sscCatalog, winners: sscWinners }],
]);
const aliases = new Map();
/** 两个进程启动时按唯一名称识别旧数据，原编码继续绑定密文、订单和开奖结果。 */
export async function bindGames(pool) {
  const games = await rows(
    pool,
    "SELECT game,title FROM games WHERE title='重庆时时彩'",
  );
  for (const g of games)
    if (/^g[a-f0-9]{14}$/.test(g.game)) aliases.set(g.game, "cqssc");
}
/** 仅用于查找实现，不能用返回值替换业务记录主键。 */
export const gameKey = (code) => aliases.get(code) ?? code;
export const playsFor = (code) => modules.get(gameKey(code));
