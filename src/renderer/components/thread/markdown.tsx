// Markdown 渲染：remark/rehype 生成 hast，再转成 React 元素。按块切分并逐块缓存，
// 流式输出时只有最后一块重新解析。
import type { Element, ElementContent } from "hast";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { createContext, memo, useContext, type ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { cn } from "@/lib/cn";
import { splitMarkdownBlocks } from "@/lib/markdown-blocks";
import { CodeBlock } from "./code-block";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

/** 当前渲染的块在整条消息里的编号，代码块用它记住有没有展开。 */
const BlockContext = createContext("");

function Pre({ node }: { node?: Element }) {
  const block = useContext(BlockContext);
  const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  if (!code) return null;
  const classes = (code.properties.className as string[] | undefined) ?? [];
  const info = classes.find((name) => name.startsWith("language-"))?.slice("language-".length) ?? "";
  return (
    <CodeBlock
      id={`${block}:${node!.position?.start.line}`}
      code={textOf(code).replace(/\n$/, "")}
      info={info}
      meta={(code.data as { meta?: string } | undefined)?.meta}
    />
  );
}

const components: Partial<Components> = {
  pre: Pre,
  // 宽表自己横向滚动，不撑开正文。
  table: ({ children }: { children?: ReactNode }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }: { href?: string; children?: ReactNode }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

const Block = memo(function Block({ source }: { source: string }) {
  const tree = processor.runSync(processor.parse(source));
  return toJsxRuntime(tree, { Fragment, jsx, jsxs, components, passNode: true });
});

/** id 用来记住代码块的展开状态，消息用条目 ID。 */
export function Markdown({ id, text, className }: { id: string; text: string; className?: string }) {
  const blocks = splitMarkdownBlocks(text);
  return (
    <div className={cn("prose-tn selectable", className)}>
      {blocks.map((block, index) => (
        <BlockContext key={index} value={`${id}/${index}`}>
          <Block source={block} />
        </BlockContext>
      ))}
    </div>
  );
}
