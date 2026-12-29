/** 一条消息的文字上限（UTF-8 字节），约合 5 万 token。再长的转成附件，由 Agent 按需读取。 */
export const MAX_TEXT = 150 * 1024;

/** 按 UTF-8 算是否超过 max 字节。一个字符最多三字节，短的不必编码。 */
export const exceedsBytes = (text: string, max: number) => text.length * 3 > max && new TextEncoder().encode(text).length > max;
export const isLongText = (text: string) => exceedsBytes(text, MAX_TEXT);

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 在正文里的 @名字 处拆开，奇数位是名字。一个名字是另一个的开头时按长的算。 */
export const splitMentions = (text: string, names: string[]): string[] =>
  names.length ? text.split(new RegExp(`@(${names.toSorted((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`)) : [text];

/** 删掉正文里第一处 @name。names 是全部已选的名字，用来避开以它开头的更长名字。 */
export const removeMention = (text: string, names: string[], name: string): string => {
  const parts = splitMentions(text, names);
  const at = parts.findIndex((part, index) => index % 2 && part === name);
  return parts.map((part, index) => index === at ? "" : index % 2 ? "@" + part : part).join("");
};

/** 回复摘要：去掉代码块和常见 Markdown 标记，压成一段。 */
export const excerpt = (markdown: string) =>
  markdown.replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*(#+|>|[-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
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
