// 把 Markdown 按块切开，流式输出时只有最后一块在变，前面的块可以复用渲染结果。

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CONTINUES = /^(?:[ \t]|[-*+][ \t]|\d{1,9}[.)][ \t]|>)/;

/** 在代码围栏之外的空行处断开；下一行缩进、是列表项或引用时视为同一块的延续。 */
export function splitMarkdownBlocks(text: string): string[] {
  const lines = text.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const marker = FENCE.exec(line)?.[1];
    if (marker) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    }
    const next = lines[i + 1];
    const breaks =
      fence === null && line.trim() === "" && current.length > 0 && next !== undefined && next.trim() !== "" && !CONTINUES.test(next);
    current.push(line);
    if (breaks) {
      blocks.push(current.join("\n"));
      current = [];
    }
  }
  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks;
}

/** 代码块标题：信息串里写了文件名就用文件名，否则用语言名。认得 ```ts src/a.ts、```ts title="a.ts"、```ts:src/a.ts 这几种写法。 */
export function codeInfo(lang: string, meta = ""): { lang: string; name: string } {
  const [head = "", ...rest] = lang.split(":");
  const inline = rest.join(":").replace(/^\d+:\d+:/, "");
  const titled = /(?:title|file|filename)=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(meta);
  const bare = meta.split(/\s+/).find((word) => /^[\w@./-]*[\w-]+\.\w+$/.test(word));
  const name = titled?.[1] ?? titled?.[2] ?? titled?.[3] ?? (inline || bare);
  return { lang: head.toLowerCase(), name: name || head };
}
