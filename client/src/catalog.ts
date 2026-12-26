/** 客户端菜单与页面身份；路由、按钮及数据使用同一份定义。 */
export const games = [
  { id: "pc28", name: "加拿大PC28" },
  { id: "ca3d", name: "加拿大28(3D)" },
  { id: "bingo", name: "宾果28(3D)" },
  { id: "fc3d", name: "福彩3D" },
  { id: "pl3", name: "体彩排列3" },
  { id: "cqssc", name: "重庆时时彩" },
];
export const pcPlays = [
  { id: "main", name: "主势盘" },
  { id: "position", name: "定位" },
  { id: "trend", name: "结果走势" },
];
export const threePlays = [
  { id: "quick", name: "快译" },
  { id: "sides", name: "两面" },
  { id: "single", name: "独胆" },
  { id: "double", name: "双飞" },
  { id: "group3", name: "组选三" },
  { id: "group6", name: "组选六" },
  { id: "one", name: "一码定" },
  { id: "two", name: "二码定" },
  { id: "straight", name: "直选" },
  { id: "sum", name: "和值跨度" },
  { id: "edge", name: "沾边赖" },
  { id: "multiple", name: "全复式" },
  { id: "banker", name: "全胆拖" },
];
/** 路由只暴露已实现的玩法页面，五球通过聊天室独立选号。 */
export function playsFor(name: string) {
  if (name === "重庆时时彩") return [{ id: "chat", name: "聊天" }];
  return name === "加拿大PC28" ? pcPlays : threePlays;
}
export const profilePages = [
  { id: "info", name: "会员资料" },
  { id: "ledger", name: "账变明细" },
  { id: "api", name: "API接口" },
  { id: "docs", name: "接口文档" },
  { id: "password", name: "修改密码" },
];
/** 为给定彩种生成可刷新和可后退的业务页面地址。 */
export function gamePath(name: string, playName?: string) {
  const game = games.find((g) => g.name === name) || games[0];
  const list = playsFor(game.name);
  return `/game/${game.id}/${(list.find((p) => p.name === playName) || list[0]).id}`;
}
/** 为个人资讯各页签生成独立地址，避免刷新后退回默认资料页。 */
export function profilePath(name: string) {
  return `/profile/${(profilePages.find((p) => p.name === name) || profilePages[0]).id}`;
}
