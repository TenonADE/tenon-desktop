import { t } from "@/i18n";
import { replyKinds, type ReplyKind } from "./reply-card";

/** 一条消息的文字上限（UTF-8 字节），约合 5 万 token。再长的转成附件，由 Agent 按需读取。 */
export const MAX_TEXT = 150 * 1024;

/** 按 UTF-8 算是否超过 max 字节。一个字符最多三字节，短的不必编码。 */
export const exceedsBytes = (text: string, max: number) => text.length * 3 > max && new TextEncoder().encode(text).length > max;
export const isLongText = (text: string) => exceedsBytes(text, MAX_TEXT);

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 标题有相同开头时按最长的匹配，输入框和已发送的消息共用。 */
const mentionPattern = (names: string[]) =>
  new RegExp(`@(${names.toSorted((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`, "g");

/** 奇数位是名字，不含 @。 */
export const splitMentions = (text: string, names: string[]): string[] =>
  names.length ? text.split(mentionPattern(names)) : [text];

/** 在原生输入框里的范围，包含 @，用和光标相同的 UTF-16 偏移。 */
export const mentionRanges = (text: string, names: string[]) =>
  names.length ? Array.from(text.matchAll(mentionPattern(names)), match => ({
    title: match[1]!, start: match.index, end: match.index + match[0].length,
  })) : [];

/** 已发送的引用只定位唯一的完整标题，其他引用保留为独立入口。 */
export function sentMentionStarts(text: string, titles: string[], otherNames: string[]) {
  const names = [...titles, ...otherNames].filter(Boolean);
  const positions = new Map<string, number | undefined>();
  for (const { title, start, end } of mentionRanges(text, names)) {
    if (/[a-zA-Z0-9_.+-]/.test(text[start - 1] ?? "") || /[\p{L}\p{N}_]/u.test(text[end] ?? "")) continue;
    positions.set(title, positions.has(title) ? undefined : start);
  }
  return titles.map(title => names.indexOf(title) === names.lastIndexOf(title) ? positions.get(title) : undefined);
}

/** 摘要只保留标题，Markdown 另传文件链接的渲染方式和代码范围。 */
export function codexText(text: string, markdown?: {
  inCode(at: number): boolean;
  link(path: string, title: string): string;
}) {
  if (!text.includes("\uE200")) return text;
  return text.replace(/\uE200([^\uE200\uE201]*)(\uE201|$)/g, (raw, marker: string, end: string, at: number) => {
    if (markdown?.inCode(at)) return raw;
    if (!end && ["visualize", "cite"].some(kind => kind.startsWith(marker))) return "";
    if (marker.startsWith("cite\uE202")) return "";
    const prefix = "visualize\uE202";
    if (!marker.startsWith(prefix)) return raw;
    if (!end) return "";
    try {
      const { path, title } = JSON.parse(marker.slice(prefix.length));
      const label = typeof title === "string" ? title.trim() : "";
      if (!markdown) return label;
      if (typeof path !== "string" || !/\.html?$/i.test(path) || /[:?#\0\r\n]|^\/\//.test(path)) return "";
      return markdown.link(path, label || path.split("/").at(-1)!);
    } catch {
      return "";
    }
  });
}

// 折叠回执可能已截断，未闭合时也只留标题或种类。
const replyBlock = new RegExp(String.raw`^[ \t>]*(\x60{3,}|~{3,})[ \t]*ui[ \t]+(${replyKinds})[ \t]*\r?$([\s\S]*?)(?:^[ \t>]*\1[\x60~]*[ \t]*\r?$|(?![\s\S]))`, "gm");
export const replyTitles = (markdown: string) => markdown.replace(replyBlock,
  (_, _marker, kind: ReplyKind, body: string) =>
    /^[ \t>]*title[ \t]*:[ \t]*(.*)$/m.exec(body)?.[1]?.trim() || t(`reply.${kind}`));

/** 回复摘要：去掉代码块和常见 Markdown 标记，压成一段。 */
export const excerpt = (markdown: string) =>
  codexText(replyTitles(markdown)).replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*(#+|>|[-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);

/** 默认按卡片一行约 48 个汉字估算，外文字母算半个。纯文本保留空行。 */
export const lineCount = (text: string, columns = 48, plain = false) => text.split("\n").reduce((sum, line, index, lines) => {
  if (!line.trim()) return sum + Number(plain && index < lines.length - 1);
  const width = [...line].reduce((n, char) => n + (char.charCodeAt(0) > 0x2e7f ? 1 : 0.5), 0);
  return sum + Math.ceil(width / columns);
}, 0);

// 和协议的 emoji 格式一致，其他写法 daemon 不收。
const EMOJI = new RegExp("^(?:\\p{RGI_Emoji}|[\\p{Extended_Pictographic}&&\\p{Emoji}])$", "v");

/** 按看到的字切开，组合字符算一个。 */
export const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);

/** 取输入里的第一个表情，没有时返回 undefined。组合表情（肤色、家庭、旗帜）算一个。 */
export const firstEmoji = (text: string) =>
  graphemes(text).find((segment) => EMOJI.test(segment));
