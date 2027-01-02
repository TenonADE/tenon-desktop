// 回复里能操作的卡片：选择和小表单。回答是一条普通的用户消息，卡片的状态只从消息记录推导。
import type { AgentMessageItem, SessionItem, UserMessageItem } from "@tenonade/protocol";
import { spokenText } from "./group-timeline";
import { parseReplyBody, type ReplyData } from "./reply-card";

export interface ReplyAsk {
  /** 开始围栏在回复里的行号，从 0 算起。 */
  line: number;
  /** 卡片上的标题。同一条回复里标题相同的加上序号，回答才对得上。 */
  name: string;
  data: ReplyData;
}

const wide = /[\u3000-\u9fff\uff00-\uffef]/;
const join = (label: string, value: string) =>
  label + (/[？！：。…]$/.test(label) ? "" : /[?!:]$/.test(label) ? " " : wide.test(label) ? "：" : ": ") + value;

const fence = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(\x60{3,}|~{3,})(.*)$/;

const none: ReplyAsk[] = [];

/** 引用里的卡片只供查看，不算在内。 */
export function findAsks(text: string): ReplyAsk[] {
  if (!/ui[ \t]+(?:choice|form)/.test(text)) return none;
  const asks: ReplyAsk[] = [];
  let open: { line: number; marker: string; info: string; body: string[] } | undefined;
  const close = () => {
    const kind = /^[ \t]*ui[ \t]+(choice|form)[ \t]*$/.exec(open!.info)?.[1];
    const data = kind && parseReplyBody(kind as "choice" | "form", open!.body.join("\n"));
    if (data && data.kind !== "table") {
      let name = data.title!;
      for (let n = 2; asks.some(ask => ask.name === name); n++) name = data.title + (wide.test(data.title!) ? `（${n}）` : ` (${n})`);
      asks.push({ line: open!.line, name, data });
    }
    open = undefined;
  };
  text.split(/\r?\n/).forEach((line, at) => {
    const [, marker, info] = fence.exec(line) ?? [];
    if (!open) {
      if (marker && !(marker[0] === "\x60" && info!.includes("\x60"))) open = { line: at, marker, info: info!, body: [] };
    } else if (marker?.startsWith(open.marker) && !info!.trim()) close();
    else open.body.push(line);
  });
  if (open) close();
  return asks;
}

const known = new WeakMap<AgentMessageItem, ReplyAsk[]>();
export function asksOf(item: AgentMessageItem): ReplyAsk[] {
  const asks = known.get(item) ?? findAsks(item.text);
  known.set(item, asks);
  return asks;
}

/** 还没动过时各项的值：选择没有默认，表单用给出的默认值。 */
export const initialValues = ({ kind, fields }: ReplyData) => kind === "choice" ? [""] : fields.map(({ value }) => value);

export function canSendAsk({ data }: ReplyAsk, values: string[]): boolean {
  return values.some(value => value.trim()) && data.fields.every(({ required }, at) => !required || !!values[at]?.trim());
}

/** 发出的消息，只有卡片上看得到的问题和回答。没填的项不写。 */
export function askMessage({ name, data }: ReplyAsk, values: string[]): string {
  if (data.kind === "choice") return join(name, values[0]!);
  return [name, ...data.fields.flatMap(({ label }, at) => values[at]?.trim() ? [join(label, values[at].trim())] : [])].join("\n");
}

/** 消息是这张卡的回答时，取回各项的值。 */
export function readAnswer(ask: ReplyAsk, message: string): string[] | undefined {
  const text = message.trim();
  if (ask.data.kind === "choice") {
    const row = ask.data.rows.find(([label]) => askMessage(ask, [label!]) === text);
    return row && [row[0]!];
  }
  const [title, ...lines] = text.split("\n");
  if (title !== ask.name || !lines.length) return;
  const values = ask.data.fields.map(({ label, options }) => {
    const start = join(label, "");
    const value = lines[0]?.startsWith(start) ? lines[0].slice(start.length) : "";
    if (!value || (options.length && !options.includes(value))) return "";
    lines.shift();
    return value;
  });
  return lines.length ? undefined : values;
}

/** 收成一行时显示的问题和回答。 */
export const askSummary = ({ name }: ReplyAsk, values: string[], separator: string) => join(name, values.filter(Boolean).join(separator));

/** 这条消息回答了同一条回复里的哪张卡。 */
export const answeredAsk = (asks: ReplyAsk[], message: string) => asks.findIndex(ask => readAnswer(ask, message));

export type AskState = { type: "open" | "skipped" } | { type: "answered"; values: string[] };

/**
 * items[at] 这条回复里第 index 张卡的状态。回答了同一条回复里的别的卡，这张仍可以答；用户说了别的话就算跳过。
 * 之后的回复又问了同一个问题时，再往后的回答算新卡的。
 */
export function askState(items: readonly SessionItem[], at: number, index: number, spoken: (item: UserMessageItem) => boolean): AskState {
  const asks = asksOf(items[at] as AgentMessageItem);
  const { name } = asks[index]!;
  let skipped = false;
  for (const item of items.slice(at + 1)) {
    if (item.type === "agentMessage" && asksOf(item).some(ask => ask.name === name)) return { type: "skipped" };
    if (item.type !== "userMessage" || item.parentItemId !== undefined || !spoken(item)) continue;
    const text = spokenText(item);
    const answered = answeredAsk(asks, text);
    if (answered === index) return { type: "answered", values: readAnswer(asks[index]!, text)! };
    if (answered < 0) skipped = true;
  }
  return { type: skipped ? "skipped" : "open" };
}
