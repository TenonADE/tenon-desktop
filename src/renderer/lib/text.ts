/** 回复摘要：去掉代码块和常见 Markdown 标记，压成一段。 */
export const excerpt = (markdown: string) =>
  markdown.replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*(#+|>|[-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);

/** 取输入里的第一个表情，没有时返回 undefined。组合表情（肤色、家庭、旗帜）算一个。 */
export const firstEmoji = (text: string) =>
  [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment)
    .find((segment) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment));
