/** 两套版面共享的选号模型，防止手机与PC菜单内容不同步。 */
export interface BetOption {
  key: string;
  label: string;
  odds: string;
}
export interface BetGroup {
  title: string;
  columns: number;
  items: BetOption[];
}
const numbers = Array.from({ length: 10 }, (_, i) => String(i));
const op = (key: string, label = key): BetOption => ({ key, label, odds: "" });
/** 仅维护玩法选项，未配置的赔率不展示。 */
function options(
  game: string,
  play: string,
  sub = "",
  filter = "",
): BetGroup[] {
  if (game === "加拿大PC28") {
    if (play === "定位")
      return ["第1球", "第2球", "第3球"].map((n) => ({
        title: n,
        columns: 5,
        items: [
          ...numbers.map((v) => op(`${n} ${v}`, v)),
          ...["大", "小", "单", "双"].map((v) => op(`${n} ${v}`, v)),
        ],
      }));
    return [
      {
        title: "和值",
        columns: 4,
        items: Array.from({ length: 28 }, (_, i) => {
          const n = (i % 4) * 7 + Math.floor(i / 4);
          return op(String(n), String(n));
        }),
      },
      {
        title: "色波/豹顺对",
        columns: 3,
        items: ["红波", "绿波", "蓝波", "豹子", "顺子", "对子"].map((n, i) =>
          op(n),
        ),
      },
      {
        title: "和值两面/过关",
        columns: 5,
        items: [
          "大",
          "单",
          "极大",
          "大单",
          "大双",
          "小",
          "双",
          "极小",
          "小单",
          "小双",
        ].map((n, i) => op(n)),
      },
      {
        title: "百家乐",
        columns: 5,
        items: ["庄", "庄对", "和", "闲对", "闲"].map((n) => op(n)),
      },
    ];
  }
  if (play === "两面")
    return ["佰", "拾", "个", "佰拾尾数", "佰个尾数", "拾个尾数", "和值"]
      .map((n) => ({
        title: n,
        columns: 6,
        items: [
          "大",
          "小",
          "单",
          "双",
          ...(n === "和值" ? [] : ["质", "合"]),
        ].map((v) => op(n + " " + v, v)),
      }))
      .concat([
        {
          title: "全包",
          columns: 4,
          items: ["组三全包", "组六全包", "对子全包", "豹子全包"].map((n) =>
            op(n),
          ),
        },
      ]);
  if (play === "一码定")
    return ["佰位", "拾位", "个位"].map((n, j) => ({
      title: n,
      columns: 5,
      items: numbers.map((v) =>
        op(`${n} ${v}`, j === 0 ? `${v}**` : j === 1 ? `*${v}*` : `**${v}`),
      ),
    }));
  if (play === "和值跨度")
    return [
      {
        title: "和值",
        columns: 4,
        items: Array.from({ length: 28 }, (_, i) => op(`和值 ${i}`, String(i))),
      },
      {
        title: "跨度",
        columns: 5,
        items: numbers.map((v) => op(`跨度 ${v}`, v)),
      },
    ];
  let list: BetOption[] = [];
  if (play === "独胆") list = numbers.map((v) => op(v, v));
  if (play === "双飞")
    for (let a = 0; a < 10; a++)
      for (let b = a; b < 10; b++) list.push(op(`${a}${b}`, `${a}${b}`));
  if (play === "二码定")
    for (let a = 0; a < 100; a++) {
      const v = String(a).padStart(2, "0");
      list.push(
        op(
          `${sub} ${v}`,
          sub === "佰个定位"
            ? `${v[0]}*${v[1]}`
            : sub === "拾个定位"
              ? `*${v}`
              : `${v}*`,
        ),
      );
    }
  if (play === "直选")
    list = Array.from({ length: 1000 }, (_, i) =>
      op(String(i).padStart(3, "0"), String(i).padStart(3, "0")),
    );
  if (play === "组选三")
    for (let a = 0; a < 10; a++)
      for (let b = 0; b < 10; b++)
        if (a !== b)
          list.push(op([a, a, b].sort().join(""), [a, a, b].sort().join("")));
  if (play === "组选六")
    for (let a = 0; a < 10; a++)
      for (let b = a + 1; b < 10; b++)
        for (let c = b + 1; c < 10; c++)
          list.push(op(`${a}${b}${c}`, `${a}${b}${c}`));
  return [
    {
      title:
        play === "直选"
          ? "三字定位"
          : play === "二码定"
            ? "二字定位"
            : sub || play,
      columns: 5,
      items: list.filter((i) => !filter || i.label.includes(filter)),
    },
  ];
}
/** 参考站存在的子玩法导航，PC页签与手机页签共用。 */
export function subtypesFor(play: string): string[] {
  return play === "组选三"
    ? ["组三组选", "组三2-9码", "组三胆拖"]
    : play === "组选六"
      ? ["组六组选", "组六3-10码", "组六胆拖"]
      : play === "二码定"
        ? ["佰拾定位", "佰个定位", "拾个定位"]
        : play === "沾边赖"
          ? ["组三沾边赖", "组六沾边赖"]
          : [];
}
/** 仅生成预览号码，不定义真实组合规则或结算。 */
export function previewCombinations(
  play: string,
  sub: string,
  digits: string[],
  bankers: string[],
  drags: string[],
): string[] {
  if (play === "全胆拖" || sub.includes("胆拖"))
    return bankers.flatMap((b) => drags.map((d) => `${b}拖${d}`));
  if (digits.length < 2) return [];
  const output: string[] = [];
  for (let a = 0; a < digits.length; a++)
    for (let b = a + (play === "全复式" ? 0 : 1); b < digits.length; b++) {
      if (play === "全复式")
        for (const c of digits) output.push(digits[a] + digits[b] + c);
      else if (play === "组选三" || sub.startsWith("组三"))
        output.push(
          digits[a] + digits[a] + digits[b],
          digits[a] + digits[b] + digits[b],
        );
      else
        for (let c = b + 1; c < digits.length; c++)
          output.push(digits[a] + digits[b] + digits[c]);
    }
  return [...new Set(output)].slice(0, 1000);
}

/** 选项仅显示后台已启用的对应赔率，缺少规则时保留空值。 */
export function createGroups(
  game: string,
  play: string,
  sub = "",
  filter = "",
  rules: { game: string; play: string; choice: string; odds: string }[] = [],
): BetGroup[] {
  const rates = new Map(
    rules
      .filter((r) => r.game === game && r.play === play)
      .map((r) => [r.choice, r.odds]),
  );
  return options(game, play, sub, filter).map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      odds: rates.get(item.key) ?? rates.get("") ?? "",
    })),
  }));
}
