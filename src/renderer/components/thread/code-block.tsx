import { Collapsible } from "@base-ui/react/collapsible";
import { memo, useMemo, useSyncExternalStore } from "react";
import type { ThemedToken } from "shiki/core";
import { buttonVariants } from "@/components/ui/button";
import { currentHighlighter, LineHighlighter, subscribeHighlighter } from "@/lib/highlight";
import { codeInfo } from "@/lib/markdown-blocks";
import { useT } from "@/i18n";
import { Fold, useExpanded } from "./scope";
import { CopyButton } from "./sections";

/** 超过这么多行就先折叠，只留开头几行。 */
const LONG = 20;
const PREVIEW = 7;

const CodeLine = memo(function CodeLine({ number, text, tokens }: { number: number; text: string; tokens?: ThemedToken[] }) {
  return (
    <div className="flex px-3.5">
      <span aria-hidden className="mr-4 min-w-4 shrink-0 text-right text-fg-disabled select-none">{number}</span>
      <span className="shiki whitespace-pre">
        {tokens?.length ? tokens.map((token) => <span key={token.offset} style={token.htmlStyle}>{token.content}</span>) : text || " "}
      </span>
    </div>
  );
});

export function CodeBlock({ id, code, info, meta }: { id: string; code: string; info: string; meta?: string }) {
  const t = useT();
  const [expanded, setExpanded] = useExpanded(id);
  const { lang, name } = codeInfo(info, meta);
  const core = useSyncExternalStore(subscribeHighlighter, currentHighlighter, currentHighlighter);
  const highlighter = useMemo(() => core && lang ? new LineHighlighter(core, lang) : undefined, [core, lang]);

  const lines = code.split("\n");
  const long = lines.length > LONG;
  const open = !long || expanded;
  // 折叠时只算看得见的几行。
  const tokens = highlighter?.highlight(open ? lines : lines.slice(0, PREVIEW)) ?? [];
  const row = (text: string, at: number) => <CodeLine key={at} number={at + 1} text={text} tokens={tokens[at]} />;

  return (
    <Collapsible.Root open={open} onOpenChange={setExpanded} className="group/code overflow-hidden rounded-lg border border-line bg-code">
      <div className="flex h-8.5 items-center pr-2 pl-3.5 text-xs text-fg-subtle select-none">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <CopyButton text={code} className="opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100" />
      </div>
      <div className="overflow-x-auto pb-2.5 font-mono text-[12.5px] leading-[1.7] text-fg-body">
        <div className="w-max min-w-full">
          {lines.slice(0, PREVIEW).map(row)}
          <Fold>{lines.slice(PREVIEW).map((text, at) => row(text, at + PREVIEW))}</Fold>
        </div>
      </div>
      {long && (
        <div className="flex justify-center pb-2.5">
          <Collapsible.Trigger className={buttonVariants({ size: "sm", className: "border-0 bg-selected" })}>
            {expanded ? t("steps.collapse") : t("steps.showMoreLines", { count: lines.length - PREVIEW })}
          </Collapsible.Trigger>
        </div>
      )}
    </Collapsible.Root>
  );
}
