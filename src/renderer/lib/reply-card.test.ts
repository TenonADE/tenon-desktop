import { expect, it } from "vitest";
import { parseReplyCard, type ReplyData } from "./reply-card";

const parse = (kind: string, body: string, end = "```") =>
  parseReplyCard("```ui " + kind + "\n" + body + "\n" + end, body) as ReplyData | undefined;
const two = "名称 | 数值\n:--- | ---:\n";
const three = "| 项目 | A | B |\n| --- | --- | --- |\n";

it("无设置的数字卡保留原文、变化、转义竖线", () => {
  const body = three + "| 收入\\|支出 | ¥12 | -5% |";
  expect(parse("stats", body)).toMatchObject({
    kind: "stats", source: "```ui stats\n" + body + "\n```", rows: [["收入|支出", "¥12", "-5%"]],
  });
});

it("折线支持负数、千分位、单位、百分比和断点，未知设置忽略", () => {
  const body = "title: 本周\ntype: line\nunit: 次\nfuture: yes\n\n" + three + "|一|-1,234.5 次|+20%|\n|二||0|";
  expect(parse("chart", body)).toMatchObject({
    title: "本周", line: true, unit: "次", values: [[-1234.5, 20], [null, 0]],
  });
  expect(parse("chart", two + "一 | 3")).toMatchObject({ line: false, values: [[3]] });
});

it("用量可以超过总量，推荐列只按列名匹配", () => {
  expect(parse("usage", three + "|额度|520|500|")?.values).toEqual([[520, 500]]);
  const body = three + "|接入|**快**|[说明](https://example.org)|";
  expect(parse("compare", "recommend: B\n\n" + body)?.recommended).toBe(2);
  expect(parse("compare", "recommend: C\n\n" + body)?.recommended).toBe(-1);
});

it.each([
  ["stats", 12], ["chart", 60], ["usage", 20], ["compare", 30],
] as const)("允许 %s 恰好 %i 行，超限不截断", (kind, limit) => {
  const body = three + "|一|1|2|\n".repeat(limit).trimEnd();
  expect(parse(kind, body)?.rows).toHaveLength(limit);
  expect(parse(kind, body + "\n|二|1|2|")).toMatchObject({ kind: "table", rows: { length: limit + 1 } });
});

it("复制引用和列表中的卡片时，围栏和正文都不带外层前缀", () => {
  const body = two + "一 | 1";
  const source = "~~~ui stats\n" + body + "\n~~~~";
  for (const prefix of ["> ", "  ", ">   "]) {
    const nested = source.replaceAll("\n", "\n" + prefix);
    expect(parseReplyCard(nested, body)).toMatchObject({ source });
  }
});
