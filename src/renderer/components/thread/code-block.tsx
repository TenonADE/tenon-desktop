import { Collapsible } from "@base-ui/react/collapsible";
import { CaretUpIcon } from "@/components/ui/icons.gen";
import { createContext, memo, useContext, useMemo, useSyncExternalStore } from "react";
import type { ThemedToken } from "shiki/core";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { currentHighlighter, LineHighlighter, subscribeHighlighter } from "@/lib/highlight";
import { codeInfo } from "@/lib/markdown-blocks";
import { useT } from "@/i18n";
import { Fold, useExpanded } from "./scope";
import { CopyButton } from "./sections";

/** 超过这么多行就先折叠，只留开头几行。 */
const LONG = 20;
const PREVIEW = 7;

const CodeLine = memo(function CodeLine({ number, digits, text, tokens }: { number: number; digits: number; text: string; tokens?: ThemedToken[] }) {
  return (
    <div className="flex px-3">
      <span aria-hidden style={{ width: `${digits}ch` }} className="mr-4 shrink-0 text-right text-fg-subtle select-none">{number}</span>
      <span className="shiki whitespace-pre">
        {tokens?.length ? tokens.map((token) => <span key={token.offset} style={token.htmlStyle}>{token.content}</span>) : text || " "}
      </span>
    </div>
  );
});

/** 刚看着输出的回复为 true。 */
export const LiveContext = createContext(false);

/** 历史里的长代码先折叠；看着它输出的不折叠，这一轮结束后也不变，只能由用户收起。 */
export function CodeBlock({ id, code, info, meta }: { id: string; code: string; info: string; meta?: string }) {
  const t = useT();
  const [expanded, setExpanded] = useExpanded(id, useContext(LiveContext));
  const { lang, name } = codeInfo(info, meta);
  const core = useSyncExternalStore(subscribeHighlighter, currentHighlighter, currentHighlighter);
  const highlighter = useMemo(() => core && lang ? new LineHighlighter(core, lang) : undefined, [core, lang]);

  const lines = code.split("\n");
  const long = lines.length > LONG;
  const open = !long || expanded;
  // 折叠时只算看得见的几行。
  const tokens = highlighter?.highlight(open ? lines : lines.slice(0, PREVIEW)) ?? [];
  // 行号按最大的那个留宽，至少两位。
  const digits = Math.max(2, String(lines.length).length);
  const row = (text: string, at: number) => <CodeLine key={at} number={at + 1} digits={digits} text={text} tokens={tokens[at]} />;
  const actions = (
    <>
      <CopyButton text={code} className="text-fg-subtle" />
      {long && open && (
        <Tooltip content={t("steps.collapseCode")}>
          <Collapsible.Trigger aria-label={t("steps.collapseCode")} className={buttonVariants({ size: "icon-sm", variant: "ghost" })}><CaretUpIcon /></Collapsible.Trigger>
        </Tooltip>
      )}
    </>
  );

  return (
    <Collapsible.Root data-folded={open ? undefined : id} open={open} onOpenChange={setExpanded} className="group/code overflow-hidden rounded-md bg-code-surface">
      {name && (
        <div className="flex h-button items-center gap-1 pr-2 pl-3 text-meta text-fg-subtle select-none">
          <span className="min-w-0 flex-1 truncate">{name}</span>{actions}
        </div>
      )}
      {/* 没有写语言时不留标题行，按钮在右边单独占一列，对齐第一行，不盖住代码。 */}
      <div className="flex text-code">
        <div className={cn("min-w-0 flex-1 overflow-x-auto pb-3 font-mono text-fg-body", !name && "pt-3")}>
          <div className="w-max min-w-full">
            {lines.slice(0, PREVIEW).map(row)}
            <Fold>{lines.slice(PREVIEW).map((text, at) => row(text, at + PREVIEW))}</Fold>
          </div>
        </div>
        {!name && <div className="mt-[calc(12px+(1lh-24px)/2)] flex shrink-0 self-start px-2">{actions}</div>}
      </div>
      {long && !open && (
        <div className="flex justify-center pb-3">
          <Collapsible.Trigger className={buttonVariants({ size: "sm", variant: "raised" })}>{t("steps.showMoreLines", { count: lines.length - PREVIEW })}</Collapsible.Trigger>
        </div>
      )}
    </Collapsible.Root>
  );
}
