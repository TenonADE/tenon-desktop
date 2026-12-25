/** 回复摘要：去掉代码块和常见 Markdown 标记，压成一段。 */
export const excerpt = (markdown: string) =>
  markdown.replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*(#+|>|[-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);

// 和协议的 emoji 格式一致，其他写法 daemon 不收。
const EMOJI = new RegExp("^(?:\\p{RGI_Emoji}|[\\p{Extended_Pictographic}&&\\p{Emoji}])$", "v");

/** 按看到的字切开，组合字符算一个。 */
export const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);

/** 取输入里的第一个表情，没有时返回 undefined。组合表情（肤色、家庭、旗帜）算一个。 */
export const firstEmoji = (text: string) =>
  graphemes(text).find((segment) => EMOJI.test(segment));
