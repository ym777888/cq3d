/** 输入面板与底部指令框共用相同校验，任何无效行都不得进入确认弹窗。 */
export function parseRoomOrder(text: string, pc: boolean) {
  const lines = text
    .trim()
    .split(/\n/)
    .filter((s) => s.trim());
  if (!lines.length || lines.length > 1000) return null;
  const items = [];
  for (const line of lines) {
    const pair = line
      .trim()
      .match(/^(.+?)\s*(?:[=＝]|\s)\s*(\d+(?:\.\d{1,2})?)(?:元)?$/);
    if (!pair) return null;
    const choice = pair[1].trim().replace(/\s+/g, " "),
      amount = Number(pair[2]);
    const valid = pc
      ? /^(?:和值?(?:[0-9]|1[0-9]|2[0-7])|[红绿蓝]波|豹子|顺子|对子|[大小][单双]?|极[大小]|[庄闲]对?|和|[单双]|[百十个][大小单双0-9])$/.test(
          choice,
        )
      : /^(?:[大小单双]|(?:直选|组选[三六]) \d{3})$/.test(choice);
    if (!valid || amount < 1 || amount > 100000) return null;
    items.push({ content: "聊天快译 · " + choice, amount });
  }
  return items;
}

/** 金额预览先按分计算，超出单注上限的输入也要计入每轮限注判断。 */
export function inputCents(text: string) {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(text.trim())) return 0;
  return Math.round(Number(text) * 100);
}
/** 以分为单位解析每注，拒绝指数、负数、额外小数位及越界金额。 */
export function stakeCents(text: string) {
  const cents = inputCents(text);
  return cents >= 100 && cents <= 10000000 ? cents : 0;
}
/** 快捷输入支持“大50”“和值17=20”“百位单 10”等，每行一注，整单校验。 */
export function pcLines(text: string) {
  const lines = text
    .trim()
    .split(/\n/)
    .filter((x) => x.trim());
  if (!lines.length || lines.length > 100) throw Error("每单限 1 至 100 注");
  return lines.map((line, i) => {
    const raw = line
      .trim()
      .replace(/元$/, "")
      .replace(/([百十个])位/, "$1")
      .replaceAll("＝", "=");
    const m =
      raw.match(/^(.+?)(?:\s*=\s*|\s+)(\d+(?:\.\d{1,2})?)$/) ??
      raw.match(
        /^([百十个]?[大小单双]|大单|大双|小单|小双|极大|极小|对子|顺子|豹子|红波|绿波|蓝波|庄对?|闲对?|和)(\d+(?:\.\d{1,2})?)$/,
      );
    if (!m) throw Error("第 " + (i + 1) + " 行请按「玩法=金额」填写");
    const label = m[1].trim().replace(/^(?:和|和值)?(\d{1,2})$/, "和值$1");
    const cents = stakeCents(m[2]);
    if (
      !cents ||
      !/^(?:和值(?:[0-9]|1[0-9]|2[0-7])|[红绿蓝]波|豹子|顺子|对子|[大小][单双]?|极[大小]|单|双|[庄闲]对?|和|[百十个][大小单双0-9])$/.test(
        label,
      )
    )
      throw Error("第 " + (i + 1) + " 行玩法或金额无效");
    return { label, cents };
  });
}
