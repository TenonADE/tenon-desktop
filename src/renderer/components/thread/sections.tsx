// 步骤展开后的内容：命令和输出合成一块，改动、记忆各一块，每块一个复制按钮。
import { Collapsible } from "@base-ui/react/collapsible";
import type { DiffContent } from "@tenonade/protocol";
import { CaretRightIcon, CheckIcon, CopyIcon } from "@/components/ui/icons.gen";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { toastError } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { displayPath } from "@/lib/file-refs";
import { firstLine } from "@/lib/steps";
import { diffLines, diffText, type ToolSection } from "@/lib/tool-output";
import { useT } from "@/i18n";
import { StepPaths } from "./file-link";
import { ImagePreview } from "./image-preview";
import { displayName, joined, type ToolChat, type ToolRow } from "@/lib/tenon-tools";
import { openDelegation, openSession } from "@/state/actions";
import { agentName } from "@/state/agent-setup";
import { peerHostName, selectRowStatus, sessionHost, sessionTitle, useApp, useSlice } from "@/state/store";
import { Fold, ThreadContext, useExpanded } from "./scope";
import { ScrollBox } from "./scroll-box";

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const name = copied ? t("steps.copied") : (label ?? t("steps.copy"));
  return (
    <Tooltip content={name}>
      <button
        type="button"
        aria-label={name}
        onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => toastError(t("common.copyFailed")))}
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-md text-fg-muted transition-colors hover:bg-hover hover:text-fg [&_svg]:size-icon",
          className,
        )}
      >
        {copied ? <CheckIcon className="text-status-success" /> : <CopyIcon />}
      </button>
    </Tooltip>
  );
}

export function Section({ label, copy, children }: { label: ReactNode; copy?: string; children: ReactNode }) {
  return (
    <section>
      <div className="flex h-button-sm items-center text-meta text-fg-subtle">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {copy && <CopyButton text={copy} />}
      </div>
      {children}
    </section>
  );
}

export const preClass =
  "selectable max-h-[240px] font-mono text-code break-words whitespace-pre-wrap text-fg-body";

const LINE_CLASS = {
  "+": "bg-status-success-surface",
  "-": "bg-status-error-surface",
  "@": "text-fg-subtle",
};

/** 按增删着色的改动，超过 240px 在内部滚动。 */
export function DiffView({ diff, className }: { diff: DiffContent; className?: string }) {
  const t = useT();
  return (
    <div className={cn("overflow-hidden rounded-md in-[.tn-sub]:rounded-sm bg-code-surface", className)}>
      <ScrollBox className="selectable py-2 font-mono text-code text-fg-body">
        <div className="w-max min-w-full">
          {diffLines(diff).map((line, at) => (
            <div key={at} className={cn("flex px-3 whitespace-pre", LINE_CLASS[line.mark])}>
              <span aria-hidden className="w-[5ch] shrink-0 text-fg-subtle select-none">{line.number}</span>
              {line.mark !== "@" && <span className="w-[2ch] shrink-0 text-fg-subtle">{line.mark}</span>}
              <span>{line.text}</span>
            </div>
          ))}
          {diff.truncated && <div className="px-3 text-fg-subtle">{t("steps.truncated")}</div>}
        </div>
      </ScrollBox>
    </div>
  );
}

/** 增删行数，为零的不显示。 */
export function DiffCount({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="shrink-0 tabular-nums empty:hidden">
      {additions > 0 && <span className="text-status-success">+{additions}</span>}
      {additions > 0 && deletions > 0 && " "}
      {deletions > 0 && <span className="text-status-error">−{deletions}</span>}
    </span>
  );
}

/** 展开内容的一块。复制按钮在右上角，悬停或聚焦时出现，首行右侧给它留 40。 */
export function Block({ copy, label, children }: { copy: string; label?: string; children: ReactNode }) {
  return (
    <div className="group/block relative overflow-hidden rounded-md bg-field">
      {children}
      <CopyButton text={copy} label={label} className="absolute top-1 right-2 opacity-0 group-hover/block:opacity-100 focus-visible:opacity-100" />
    </div>
  );
}

export const blockPre = cn(preClass, "py-2 pr-10 pl-3");
/** 块里弱化的一行：目录、退出码、条目名。 */
const noteClass = "selectable pr-10 pl-3 text-meta break-all text-fg-subtle";

/** 超过这么多行的命令先收起，先看到输出。 */
const LONG_COMMAND = 4;

function RunBlock({ id, roots, section: { command, cwd, output, exitCode } }: {
  id: string; roots: string[]; section: Extract<ToolSection, { type: "run" }>;
}) {
  const t = useT();
  const [open, setOpen] = useExpanded(`${id}/command`);
  const lines = command?.split("\n").length ?? 0;
  const text = <ScrollBox as="pre" className={cn(blockPre, "text-fg-muted", lines > LONG_COMMAND && "pt-0")}>{command}</ScrollBox>;
  return (
    <Block copy={[command, output].filter(Boolean).join("\n\n")} label={command && t("steps.copyRun")}>
      {cwd && cwd !== roots[0] && <p title={cwd} className={cn(noteClass, "pt-2")}>{t("steps.cwd", { path: displayPath(cwd, roots) })}</p>}
      {lines > LONG_COMMAND ? (
        <Collapsible.Root open={open} onOpenChange={setOpen}>
          <Collapsible.Trigger className="group flex w-full items-center gap-1 rounded-md py-2 pr-10 pl-3 text-left text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
            {t("steps.fullCommand", { count: lines })}
            <CaretRightIcon aria-hidden className="size-icon-sm transition-transform group-data-[panel-open]:rotate-90" />
          </Collapsible.Trigger>
          <Fold>{text}</Fold>
        </Collapsible.Root>
      ) : command && text}
      {(output || exitCode !== undefined) && (
        <div className={cn(command && "border-t border-line-subtle")}>
          {output && <ScrollBox as="pre" className={blockPre}>{output}</ScrollBox>}
          {exitCode !== undefined && <p className={cn(noteClass, "pb-2", !output && "pt-2")}>{t("tool.exitCode", { code: exitCode })}</p>}
        </div>
      )}
    </Block>
  );
}

/** 委派编号只在发起它的对话内有效。跨机委派即使还没有本地对话，也可以从卡片打开。 */
export function useToolChat(chat?: ToolChat) {
  const { sessionId } = useContext(ThreadContext);
  const card = useSlice(chat?.parentSessionId ?? sessionId, slice => {
    if (!chat?.delegationId) return;
    const item = slice.items.find(entry => entry.type === "delegation" && entry.delegation.id === chat.delegationId);
    return item?.type === "delegation" ? item : undefined;
  });
  const main = useSlice(sessionId, slice => chat?.source === "main" ? slice.session?.topicOf : undefined);
  const id = card?.delegation.childSessionId ?? chat?.sessionId ?? (chat?.source === "current" ? sessionId : main);
  const title = useApp(state => id && state.sessions[id]?.session ? sessionTitle(state, id) : undefined);
  const open = card?.delegation.childSessionId ? () => openDelegation(card) : id && title ? () => openSession(id) : undefined;
  return { title: displayName(title || (card && firstLine(card.task))), open };
}

function ToolListRow({ row }: { row: ToolRow }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const chat = useToolChat(row.chat);
  const computer = useApp(state => {
    if (!row.peerId) return;
    const host = sessionHost(state, sessionId);
    return displayName(host?.peers.find(p => p.peerId === row.peerId)?.name ??
      host?.remoteRuntimes.find(r => r.peerId === row.peerId)?.name ?? peerHostName(state, row.peerId));
  });
  const status = useApp(state => {
    const id = row.chat?.sessionId;
    if (!row.text && id && state.sessions[id]?.session) return selectRowStatus(state, id);
  });
  const title = row.harness ? agentName(row.harness) : row.title || chat.title;
  const text = joined(computer, row.text, status && status !== "idle" ? t(`status.${status}`) : undefined);
  return (
    <li className="selectable py-1.5 break-words whitespace-pre-wrap">
      {chat.open ? (
        <button type="button" onClick={chat.open} className="inline-flex max-w-full items-center gap-1 rounded text-left text-link hover:underline focus-visible:ring-2 focus-visible:ring-focus">
          <span className="min-w-0 truncate">{title || t("common.unnamedSession")}</span><CaretRightIcon aria-hidden className="size-icon-sm shrink-0" />
        </button>
      ) : title && <span className="font-medium text-fg">{title}</span>}
      {text && <span className={cn("text-fg-body", (title || chat.open) && "ml-2")}>{text}</span>}
    </li>
  );
}

const FIRST_ROWS = 5;

function ToolList({ id, rows }: { id: string; rows: ToolRow[] }) {
  const t = useT();
  const [all, setAll] = useExpanded(`${id}/list`);
  return (
    <div>
      <ul className="divide-y divide-line-subtle">
        {(all ? rows : rows.slice(0, FIRST_ROWS)).map((row, i) => <ToolListRow key={i} row={row} />)}
      </ul>
      {rows.length > FIRST_ROWS && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="rounded py-1 text-meta text-link hover:underline focus-visible:ring-2 focus-visible:ring-focus">
          {all ? t("steps.collapse") : t("toolResult.more", { count: rows.length - FIRST_ROWS })}
        </button>
      )}
    </div>
  );
}

/** id 是这一步的条目 ID，用来记住长命令有没有展开。 */
export function ToolSections({ id, sections, roots, link }: { id: string; sections: ToolSection[]; roots: string[]; link: "file" | "diff" | undefined }) {
  const t = useT();
  return sections.map((section, at) => {
    switch (section.type) {
      case "list":
        return <ToolList key={at} id={id} rows={section.rows} />;
      case "body":
      case "memory":
        return (
          <Block key={at} copy={section.text}>
            {section.type === "body" && section.label && <p className={cn(noteClass, "pt-2")}>{section.label}</p>}
            <ScrollBox className="selectable py-2 pr-10 pl-3 text-body break-words whitespace-pre-wrap text-fg-body">{section.text}</ScrollBox>
            {section.type === "memory" && section.projectId && <p className={cn(noteClass, "pb-2")}>{section.projectId}</p>}
          </Block>
        );
      case "run":
        return <RunBlock key={at} id={id} roots={roots} section={section} />;
      case "diff":
        return (
          <Block key={at} copy={diffText(section.diff)}>
            <p className={cn(noteClass, "flex items-center gap-2 pt-2")}>
              <StepPaths files={[section.diff]} roots={roots} link={link} />
              <DiffCount additions={section.diff.additions} deletions={section.diff.deletions} />
            </p>
            <DiffView diff={section.diff} className="bg-transparent" />
          </Block>
        );
      case "image":
        return <ImagePreview key={at} name={section.name} itemId={section.itemId} contentIndex={section.contentIndex} />;
      case "link":
        return (
          <div key={at} className="selectable text-meta break-all text-fg-subtle">{t("tool.link", { title: section.link.title, uri: section.link.uri })}</div>
        );
    }
  });
}
