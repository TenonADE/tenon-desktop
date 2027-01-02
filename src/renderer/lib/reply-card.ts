/** 每种卡片的行数上限和列数范围，和手机一致。 */
const limits = {
  stats: [12, 2, 3],
  chart: [60, 2, 6],
  usage: [20, 3, 3],
  compare: [30, 3, 6],
  choice: [6, 1, 2],
  form: [4, 1, 4],
} as const;

export type ReplyKind = keyof typeof limits;
export const replyKinds = Object.keys(limits).join("|");

/** 表单的一项。有 options 时下拉单选，没有时填文字。 */
export interface ReplyField {
  label: string;
  options: string[];
  value: string;
  hint: string;
  required: boolean;
}

export interface ReplyData {
  kind: ReplyKind;
  source: string;
  /** 还在生成，只有已经写完整的标题和行。 */
  writing?: boolean;
  title?: string;
  unit?: string;
  line: boolean;
  /** 方案对比的列，或选择卡的行。 */
  recommended: number;
  header: string[];
  rows: string[][];
  values: (number | null)[][];
  fields: ReplyField[];
}

/** 认不出卡片但取得出表格，按普通表格显示。 */
export interface ReplyTable {
  kind: "table";
  /** 表格前面的标题、单位和其他文字。 */
  notes: string[];
  header: string[];
  rows: string[][];
}

function cells(line: string) {
  const parts = line.split(/(?<!\\)\|/);
  if (parts[0] === "") parts.shift();
  if (parts.at(-1) === "") parts.pop();
  return parts.map(part => part.trim().replaceAll("\\|", "|"));
}

const numeric = /^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:%|[\p{L}°µ/]+)?$/u;

/** 选项和字段名会原样写进消息，去掉加粗和代码标记。 */
const plain = (text: string) => text.replace(/(\*\*|\x60)(.+?)\1/g, "$2").trim();

const unique = (names: string[]) => names.every(Boolean) && new Set(names).size === names.length;

function field([name = "", choices = "", value = "", hint = ""]: string[]): ReplyField {
  const required = /^(.*[^*\s])\s*\*$/.exec(name);
  const options = choices ? choices.split(choices.includes(" / ") ? " / " : "/").map(plain) : [];
  const preset = plain(value);
  return {
    label: plain(required?.[1] ?? name), required: !!required, options, hint: plain(hint),
    value: options.length && !options.includes(preset) ? "" : preset,
  };
}

function numbers(kind: ReplyKind, row: string[]) {
  const values = row.slice(1).map(cell => !cell && kind === "chart" ? null : Number(numeric.exec(cell)?.[1]?.replaceAll(",", "")));
  return values.some(value => value !== null && !Number.isFinite(value)) || (kind === "usage" && values[1]! <= 0) ? undefined : values;
}

/** 从围栏里的正文认出卡片或表格。writing 时 body 只含写完的行，缺的部分先空着。 */
export function parseReplyBody(kind: ReplyKind, body: string, source = "", writing = false): ReplyData | ReplyTable | undefined {
  const [limit, min, max] = limits[kind];
  const lines = body.split("\n").map(line => line.trim());
  const divider = lines.findIndex((line, at) => at > 0 && !!lines[at - 1] && line.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(line) && cells(line).every(cell => /^:?-+:?$/.test(cell)));
  const settings = new Map<string, string>();
  const notes: string[] = [];
  for (const line of divider < 0 ? lines : lines.slice(0, divider - 1)) {
    const setting = /^([^:|]+):\s*(.*)$/.exec(line);
    if (setting) settings.set(setting[1]!.trim(), setting[2]!);
    else if (line && !/^-+$/.test(line)) notes.push(line);
  }
  const header = divider < 0 ? [] : cells(lines[divider - 1]!);
  const rows = divider < 0 ? [] : lines.slice(divider + 1).filter(Boolean).map(cells);
  const ask = kind === "choice" || kind === "form";
  const title = ask ? plain(settings.get("title") ?? "") : settings.get("title");
  const unit = settings.get("unit");
  const type = settings.get("type");
  const card = (shown: string[][]): ReplyData => ({
    kind, source, title, unit, header, line: type === "line",
    rows: kind === "choice" ? shown.map(row => row.map(plain)) : shown,
    values: kind === "chart" || kind === "usage" ? shown.map(row => numbers(kind, row)!) : [],
    fields: kind === "form" ? shown.map(field) : [],
    recommended: kind === "choice" ? shown.findIndex(([name]) => plain(name!) === plain(settings.get("recommend") ?? ""))
      : header.findIndex((name, index) => index > 0 && name === settings.get("recommend")),
    ...(writing && { writing }),
  });
  const sized = header.length >= min && header.length <= max;
  const valid = (row: string[]) => sized && row.length === header.length && ((kind !== "chart" && kind !== "usage") || !!numbers(kind, row));
  if (writing) return card(rows.filter(valid).slice(0, limit));
  if (!rows.length) return;

  if (!notes.length && rows.length <= limit && cells(lines[divider]!).length === header.length &&
    rows.every(valid) && (kind !== "chart" || !type || type === "bar" || type === "line")) {
    const data = card(rows);
    // 斜杠开头的消息会被当成命令。
    const askable = !!title && !title.startsWith("/") && (kind === "choice" ? rows.length > 1 && unique(data.rows.map(([name]) => name!))
      : unique(data.fields.map(({ label }) => label)) && data.fields.every(({ options }) => !options.length || (options.length > 1 && unique(options))));
    if (!ask || askable) return data;
  }
  const width = Math.max(header.length, ...rows.map(row => row.length));
  const fill = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? "");
  return { kind: "table", notes: [[title, unit].filter(Boolean).join(" · "), ...notes].filter(Boolean), header: fill(header), rows: rows.map(fill) };
}

const opening = new RegExp(String.raw`^(\x60{3,}|~{3,})[ \t]*ui[ \t]+(${replyKinds})[ \t]*(?:\r?\n|$)`);

/**
 * source 从开始围栏算起，body 是去掉列表缩进和引用前缀后的代码。remark 会自动补全未闭合的代码块，须用原文确认结束围栏。
 * 还在生成时给出 writing，partial 表示最后一行没写完。种类还没写完时返回 null，先不显示。
 */
export function parseReplyCard(source: string, body: string, writing?: { partial: boolean }): ReplyData | ReplyTable | null | undefined {
  const match = opening.exec(source);
  if (!match) return writing?.partial && /^(\x60{3,}|~{3,})[ \t]*ui(?:[ \t]+[a-z]*)?$/.test(source) ? null : undefined;
  const closing = /\n[ \t>]*(\x60{3,}|~{3,})[ \t]*$/.exec(source);
  const closed = !!closing?.[1]?.startsWith(match[1]!);
  const kind = match[2] as ReplyKind;
  if (writing && !closed) return parseReplyBody(kind, writing.partial ? body.slice(0, Math.max(0, body.lastIndexOf("\n"))) : body, "", true);
  // 原文切片从开始围栏算起，后续行可能带引用或列表前缀。用 remark 已去掉前缀的正文重组。
  return parseReplyBody(kind, body, match[0].trimEnd() + "\n" + body + (closed ? "\n" + closing![1] : ""));
}
