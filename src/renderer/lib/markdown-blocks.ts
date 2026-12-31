// 把 Markdown 按块切开，流式输出时只有最后一块在变，前面的块可以复用渲染结果。

import type { Element, ElementContent, Nodes } from "hast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

function visualize(body: string) {
  try {
    const { path, title } = JSON.parse(body);
    if (typeof path !== "string" || !/\.html?$/i.test(path) || /[:?#\0\r\n]|^\/\//.test(path)) return "";
    const name = typeof title === "string" && title.trim() ? title.trim() : path.split("/").at(-1)!;
    const label = name.replace(/\s+/g, " ").replace(/([\\[\]*_~\x60<>&|])/g, "\\$1");
    return `[${label}](<${path.split("/").map(encodeURIComponent).join("/")}>)`;
  } catch {
    return "";
  }
}

/** 只处理回复里的 Codex App 标记。用 Markdown 自己的代码范围跳过围栏、缩进和行内代码。 */
export function markdownTree(source: string, reply: boolean) {
  const tree = processor.parse(source);
  if (!reply || !source.includes("\uE200")) return processor.runSync(tree);
  const code: [number, number][] = [];
  function visit(node: typeof tree | (typeof tree.children)[number]) {
    if (node.type === "code" || node.type === "inlineCode") code.push([node.position!.start.offset!, node.position!.end.offset!]);
    else if ("children" in node) node.children.forEach(visit);
  }
  visit(tree);
  const text = source.replace(/\uE200([^\uE200\uE201]*)(\uE201|$)/g, (raw, marker: string, end: string, at: number) => {
    if (code.some(([start, stop]) => start <= at && at < stop)) return raw;
    if (!end && ["visualize", "cite"].some(kind => kind.startsWith(marker))) return "";
    if (marker.startsWith("cite\uE202")) return "";
    if (marker.startsWith("visualize\uE202")) return end ? visualize(marker.slice("visualize\uE202".length)) : "";
    return raw;
  });
  return processor.runSync(text === source ? tree : processor.parse(text));
}

export const imagePath = (value: string) => /\.(?:webp|png|jpe?g|gif)(?:[?#]|$)/i.test(value);

/** 句中的图片链接保留文字，预览放在这段话之后。单独的插图和下一级列表仍在原处。 */
export function placeImageLinks(node: Nodes) {
  if (!("children" in node)) return;
  node.children.forEach(placeImageLinks);
  if (node.type !== "element" || (node.tagName !== "p" && node.tagName !== "li")) return;
  const children: ElementContent[] = [];
  const links: Element[] = [];
  let continued = false;
  function flush() {
    if (continued) {
      for (const link of links) {
        children.push({ ...link, properties: { ...link.properties, imagePart: "preview" } });
        link.properties.imagePart = "label";
      }
    }
    links.length = 0;
    continued = false;
  }
  function scan(child: ElementContent) {
    if (child.type === "element" && ["strong", "em", "del"].includes(child.tagName)) {
      child.children.forEach(scan);
      return;
    }
    const anchor = child.type === "element" && child.tagName === "a";
    const nested = anchor && child.children.some(part => part.type === "element" && part.tagName === "img");
    if (anchor && !nested && imagePath(String(child.properties.href))) {
      links.push(child);
    } else if (nested || (child.type === "element" && ["br", "img", "ol", "ul", "p"].includes(child.tagName))) {
      flush();
    } else if (links.length && (child.type !== "text" || child.value.trim())) {
      continued = true;
    }
  }
  for (const child of node.children) {
    scan(child);
    children.push(child);
  }
  flush();
  node.children = children;
}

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
