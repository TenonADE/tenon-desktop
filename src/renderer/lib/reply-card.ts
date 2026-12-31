const limits = {
  stats: [12, 2, 3],
  chart: [60, 2, 6],
  usage: [20, 3, 3],
  compare: [30, 3, 6],
} as const;

export type ReplyKind = keyof typeof limits;

export interface ReplyData {
  kind: ReplyKind;
  source: string;
  title?: string;
  unit?: string;
  line: boolean;
  recommended: number;
  header: string[];
  rows: string[][];
  values: (number | null)[][];
}

function cells(line: string) {
  const parts = line.split(/(?<!\\)\|/);
  if (parts[0] === "") parts.shift();
  if (parts.at(-1) === "") parts.pop();
  return parts.map(part => part.trim().replaceAll("\\|", "|"));
}

const numeric = /^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:%|[\p{L}°µ/]+)?$/u;

/** remark 会自动补全未闭合的代码块，须用原文确认结束围栏。正文用去掉列表缩进和引用前缀后的代码。 */
export function parseReplyCard(source: string, body: string): ReplyData | undefined {
  const opening = /^(\x60{3,}|~{3,})[ \t]*ui[ \t]+(stats|chart|usage|compare)[ \t]*\r?\n/.exec(source);
  if (!opening) return;
  const closing = /\n[ \t>]*(\x60{3,}|~{3,})[ \t]*$/.exec(source);
  if (!closing?.[1]?.startsWith(opening[1]!)) return;
  const kind = opening[2] as ReplyKind;
  const [limit, min, max] = limits[kind];
  const lines = body.trim().split("\n").map(line => line.trim());
  const settings = new Map<string, string>();
  let start = 0;
  for (const line of lines) {
    const setting = /^([^:|]+):\s*(.*)$/.exec(line);
    if (!setting) break;
    settings.set(setting[1]!.trim(), setting[2]!);
    start++;
  }
  if (start && lines[start] !== "") return;
  while (lines[start] === "") start++;
  const count = lines.length - start - 2;
  if (count < 1 || count > limit) return;
  const header = cells(lines[start]!);
  const divider = cells(lines[start + 1]!);
  if (header.length < min || header.length > max || divider.length !== header.length || !divider.every(cell => /^:?-+:?$/.test(cell))) return;
  const type = settings.get("type") ?? "bar";
  if (kind === "chart" && type !== "bar" && type !== "line") return;

  const rows = lines.slice(start + 2).map(cells);
  const values: ReplyData["values"] = [];
  for (const row of rows) {
    if (row.length !== header.length) return;
    if (kind !== "chart" && kind !== "usage") continue;
    const numbers = row.slice(1).map(cell => {
      if (!cell && kind === "chart") return null;
      return Number(numeric.exec(cell)?.[1]?.replaceAll(",", ""));
    });
    if (numbers.some(value => value !== null && !Number.isFinite(value))) return;
    if (kind === "usage" && numbers[1]! <= 0) return;
    values.push(numbers);
  }
  return {
    // 原文切片从开始围栏算起，后续行可能带引用或列表前缀。用 remark 已去掉前缀的正文重组。
    source: opening[0] + body + "\n" + closing[1],
    kind, header, rows, values, line: type === "line",
    title: settings.get("title"), unit: settings.get("unit"),
    recommended: header.findIndex((name, index) => index > 0 && name === settings.get("recommend")),
  };
}
