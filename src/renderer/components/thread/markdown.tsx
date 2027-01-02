// Markdown 渲染：remark/rehype 生成 hast，再转成 React 元素。按块切分并逐块缓存，
// 流式输出时只有最后一块重新解析。
import type { Element, ElementContent, Nodes, Text } from "hast";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { createContext, memo, useContext, type ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { cn } from "@/lib/cn";
import { absoluteImagePath, linkedFile, mentionedFile, resolveMention, usedFiles } from "@/lib/file-refs";
import { blockLines, imagePath, markdownTree, placeImageLinks, splitMarkdownBlocks } from "@/lib/markdown-blocks";
import type { ReplyAsk } from "@/lib/reply-ask";
import { parseReplyCard } from "@/lib/reply-card";
import { sessionHost, useApp, useSlice } from "@/state/store";
import { webLink } from "@/lib/artifact-host";
import { ImagePreview } from "./image-preview";
import { ChatLink, parseChatLink } from "./chat-link";
import { CodeBlock } from "./code-block";
import { PlainTable, ReplyCard } from "./reply-card";
import { FileLink, useCanOpen, useMarkdownTarget } from "./file-link";
import { ThreadContext, useProjectRoot } from "./scope";

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff01-\\uff60";
/** 中英文共用的标点，只有另一边是中文时才算中文。 */
const SHARED = "“”‘’…—·";
const CJK_BREAK = new RegExp(`(?<=[${CJK}])\\n(?=[${CJK}${SHARED}])|(?<=[${SHARED}])\\n(?=[${CJK}])`, "gu");

/** 单个换行会显示成空格，两边都是中文时去掉。换行可能挨着加粗和链接，所以连着前后的文字一起看。代码不动。 */
function joinCjkLines(tree: Nodes) {
  const texts: [at: number, node: Text][] = [];
  let all = "";
  const visit = (node: Nodes) => {
    if (node.type === "text") {
      texts.push([all.length, node]);
      all += node.value;
    } else if (node.type === "element" && (node.tagName === "code" || node.tagName === "pre")) all += "\0";
    else if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  const breaks = new Set(Array.from(all.matchAll(CJK_BREAK), ({ index }) => index));
  for (const [at, node] of texts) node.value = node.value.replace(/\n/g, (line, index: number) => (breaks.has(at + index) ? "" : line));
}

/** 当前渲染的块在整条消息里的编号和起始行，代码块用编号记住有没有展开。writing 表示末尾还在生成。 */
const BlockContext = createContext({ id: "", source: "", line: 0, writing: false });

/** 正在显示的回复里能操作的卡片，其他地方的卡片只供查看。 */
export const AskContext = createContext<{ itemId: string; asks: ReplyAsk[] } | undefined>(undefined);

function Pre({ node }: { node?: Element }) {
  const { id, source, line, writing } = useContext(BlockContext);
  const live = useContext(AskContext);
  const note = useContext(NoteContext);
  const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  if (!code) return null;
  const classes = (code.properties.className as string[] | undefined) ?? [];
  const info = classes.find((name) => name.startsWith("language-"))?.slice("language-".length) ?? "";
  const body = textOf(code).replace(/\n$/, "");
  if (info === "ui" && code.position) {
    const { start, end } = code.position;
    const Link = note ? NoteAnchor : Anchor;
    const data = parseReplyCard(source.slice(start.offset, end.offset), body, writing ? { partial: !source.endsWith("\n") } : undefined);
    if (data === null) return null;
    if (data?.kind === "table") return <PlainTable data={data} Link={Link} />;
    if (data) {
      const index = data.writing ? -1 : live?.asks.findIndex(ask => ask.line === line + start.line - 1) ?? -1;
      return <ReplyCard data={data} Link={Link} ask={index < 0 ? undefined : { itemId: live!.itemId, index, ask: live!.asks[index]! }} />;
    }
  }
  return (
    <CodeBlock
      id={`${id}:${node!.position?.start.line}`}
      code={body}
      info={info}
      meta={(code.data as { meta?: string } | undefined)?.meta}
    />
  );
}

/** 链接里的行内代码不再单独变成链接。 */
const InLink = createContext(false);

const ReplyId = createContext<string | undefined>(undefined);

function ReplyImage({ src = "", alt = "", kind = "image" }: {
  src?: string; alt?: string; kind?: "image" | "link" | "preview";
}) {
  const { sessionId } = useContext(ThreadContext);
  const root = useProjectRoot(sessionId);
  const supported = useApp(state => sessionHost(state, sessionId)?.features.sessionImages);
  const replyId = useContext(ReplyId);
  const canOpen = useCanOpen("file");
  if (!replyId) return <span>{alt}</span>;
  const remote = /^https?:\/\//i.test(src) ? URL.parse(src) : null;
  if (remote && !remote.username && !remote.password) {
    return <ImagePreview key={src} name={alt || remote.pathname.split("/").at(-1) || remote.hostname} remote={remote.href} />;
  }
  const file = linkedFile(src, root);
  const path = absoluteImagePath(src) ?? file?.path;
  const name = alt || path?.split("/").at(-1) || src;
  if (supported && path && imagePath(path)) {
    return <ImagePreview key={src} name={name} path={path} replyId={replyId} filePath={canOpen ? file?.path : undefined} />;
  }
  if (kind === "preview") return null;
  if (file && canOpen) return <FileLink target={{ type: "file", ...file }}>{name}</FileLink>;
  return <span title={src}>{alt || (kind === "link" ? src : "")}</span>;
}

type AnchorProps = { node?: Element; href?: string; children?: ReactNode; inline?: boolean };

function Anchor({ node, href = "", children, inline }: AnchorProps) {
  const root = useProjectRoot(useContext(ThreadContext).sessionId);
  const images = useContext(ReplyId);
  const target = useMarkdownTarget(linkedFile(href, root), !!images);
  // 图片链接可能包着 Markdown 插图，避免嵌套按钮和链接。
  const image = node?.children.find(child => child.type === "element" && child.tagName === "img");
  if (!inline && images && image?.type === "element") {
    if (target?.type === "artifactFile") return <FileLink target={target}>{String(image.properties.alt || target.path)}</FileLink>;
    const src = imagePath(href) ? href : String(image.properties.src ?? "");
    return <ReplyImage src={src} alt={String(image.properties.alt ?? "")} />;
  }
  if (!inline && images && node && imagePath(href) && node.properties.imagePart !== "label") {
    const label = node.children.map(textOf).join("");
    return <ReplyImage src={href} alt={label === href ? "" : label} kind={node.properties.imagePart === "preview" ? "preview" : "link"} />;
  }
  const content = <InLink value>{children}</InLink>;
  const chat = parseChatLink(href);
  if (chat) return <ChatLink {...chat} title={node!.children.map(textOf).join("")}>{content}</ChatLink>;
  if (target) return <FileLink target={target}>{content}</FileLink>;
  // 桌面端只打开网址，其余的点了没有反应，按文字显示。
  if (!/^https?:/i.test(href)) return <span title={href}>{content}</span>;
  return <a href={href} target="_blank" rel="noreferrer">{content}</a>;
}

function InlineCode({ node }: { node?: Element }) {
  const text = node!.children.map(textOf).join("");
  const { sessionId } = useContext(ThreadContext);
  const root = useProjectRoot(sessionId);
  const inLink = useContext(InLink);
  const file = !inLink ? mentionedFile(text, root) : undefined;
  const path = useSlice(sessionId, (slice) => file && resolveMention(file, usedFiles(slice.items, root!)));
  const target = useMarkdownTarget(path ? { path, line: file!.line } : undefined, !!useContext(ReplyId));
  const code = <code>{text}</code>;
  return target ? <FileLink target={target}>{code}</FileLink> : code;
}

const components: Partial<Components> = {
  pre: Pre,
  // 宽表自己横向滚动，不撑开正文。
  table: ({ children }: { children?: ReactNode }) => (
    <div className="tn-table-scroll overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  a: Anchor,
  img: ReplyImage,
  // 代码块由 Pre 处理，到这里的都是行内代码。
  code: InlineCode,
};

// 笔记不识别对话、文件或代码里的路径。remarkRehype 默认丢弃原始 HTML。
const NoteContext = createContext<string | undefined>(undefined);
function InlineNoteImage({ src = "", alt = "" }: { src?: string; alt?: string }) {
  const hostId = useContext(NoteContext);
  const remote = webLink(src) && new URL(src);
  return remote && !remote.username && !remote.password
    ? <ImagePreview key={src} owner={hostId} name={alt || remote.hostname} remote={remote.href} />
    : <span>{alt}</span>;
}

function NoteAnchor({ href, children, node }: AnchorProps) {
  return href && webLink(href) && !node?.children.some(c => c.type === "element" && c.tagName === "img")
    ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
}

const noteComponents: Partial<Components> = {
  pre: Pre,
  table: components.table,
  a: NoteAnchor,
  img: InlineNoteImage,
};

const Block = memo(function Block({ id, source, line, writing, keepLines }: { id: string; source: string; line: number; writing: boolean; keepLines: boolean }) {
  const replyId = useContext(ReplyId);
  const tree = markdownTree(source);
  if (replyId && source.includes("[")) placeImageLinks(tree);
  if (!keepLines) joinCjkLines(tree);
  const content = toJsxRuntime(tree, { Fragment, jsx, jsxs, components: useContext(NoteContext) ? noteComponents : components, passNode: true });
  return <BlockContext value={{ id, source: tree.source, line, writing }}>{content}</BlockContext>;
});

/** id 用来记住代码块的展开状态，消息用条目 ID。writing 表示后面还有内容，没写完的卡片先显示骨架。 */
export function Markdown({ id, text, className, images = false, note, writing = false }: {
  note?: string; id: string; text: string; className?: string; images?: boolean; writing?: boolean;
}) {
  const blocks = splitMarkdownBlocks(text);
  const lines = blockLines(blocks);
  // 审批的说明按原样换行，不合并。
  const keepLines = !!className?.includes("whitespace-pre-line");
  return (
    <div className={cn("prose-tn selectable", className)}>
      <NoteContext value={note}><ReplyId value={images ? id : undefined}>{blocks.map((block, index) => (
        <Block key={index} id={`${id}/${index}`} source={block} line={lines[index]!} writing={writing && index === blocks.length - 1} keepLines={keepLines} />
      ))}</ReplyId></NoteContext>
    </div>
  );
}
