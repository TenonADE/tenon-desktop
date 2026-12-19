// Markdown 渲染：remark/rehype 生成 hast，再转成 React 元素。按块切分并逐块缓存，
// 流式输出时只有最后一块重新解析。代码块用 shiki 异步高亮。
import type { Element, ElementContent } from "hast";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { memo, useEffect, useState, type ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { cn } from "@/lib/cn";
import { highlight } from "@/lib/highlight";
import { splitMarkdownBlocks } from "@/lib/markdown-blocks";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (lang) void highlight(code, lang).then((result) => live && setHtml(result));
    return () => {
      live = false;
    };
  }, [code, lang]);
  const className = "overflow-x-auto rounded-lg border border-line-subtle bg-code px-3 py-2.5 font-mono text-xs leading-relaxed";
  // shiki 的输出已转义，可以直接插入。
  if (html) return <div className={cn(className, "[&_pre]:!bg-transparent")} dangerouslySetInnerHTML={{ __html: html }} />;
  return (
    <pre className={className}>
      <code>{code}</code>
    </pre>
  );
}

const components: Partial<Components> = {
  pre: ({ node }: { node?: Element }) => {
    const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
    const classes = (code?.properties.className as string[] | undefined) ?? [];
    const lang = classes.find((name) => name.startsWith("language-"))?.slice("language-".length) ?? "";
    return <CodeBlock code={code ? textOf(code).replace(/\n$/, "") : ""} lang={lang} />;
  },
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

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = splitMarkdownBlocks(text);
  return (
    <div className={cn("prose-tn selectable", className)}>
      {blocks.map((block, index) => (
        <Block key={index} source={block} />
      ))}
    </div>
  );
}
