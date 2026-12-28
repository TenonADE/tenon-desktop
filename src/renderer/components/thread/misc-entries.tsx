import type {
  CompactionItem, NoticeItem, PlanItem, PluginActivityItem, SubagentItem,
} from "@tenonade/protocol";
import { Collapsible } from "@base-ui/react/collapsible";
import { ArrowsInSimpleIcon, CaretRightIcon, CheckIcon, InfoIcon, ListChecksIcon, PuzzlePieceIcon, XCircleIcon } from "@phosphor-icons/react";
import { HarnessMark } from "@/components/harness-mark";
import { cn } from "@/lib/cn";
import type { SubagentsItem } from "@/lib/group-timeline";
import { subagentSummary } from "@/lib/overview";
import { elapsedText } from "@/lib/steps";
import { openSession } from "@/state/actions";
import { sessionHost, sessionRuntimeLabel, pluginName, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Markdown } from "./markdown";
import { PlanSteps } from "./plan-steps";
import { cardClass, InfoRow } from "./row";
import { Fold, useExpanded } from "./scope";

export function NoticeRow({ item }: { item: NoticeItem }) {
  return <InfoRow icon={<InfoIcon />} title={<span className="selectable min-w-0 py-1 whitespace-pre-wrap">{item.text}</span>} />;
}

/** 插件在准备工作区或轮次钩子里的活动：一行显示插件名、阶段、状态和最新进度。 */
export function PluginActivityRow({ item, sessionId }: { item: PluginActivityItem; sessionId: string }) {
  const t = useT();
  const name = useApp((state) => pluginName(sessionHost(state, sessionId)?.plugins ?? [], item.pluginId));
  const parts = [name, t(`pluginActivity.${item.phase}`), t(`pluginActivity.${item.status}`), item.message].filter(Boolean);
  return (
    <InfoRow icon={<PuzzlePieceIcon className={item.status === "failed" ? "text-status-error" : undefined} />} title={parts.join(" · ")} />
  );
}

export function PlanBlock({ item, sessionId }: { item: PlanItem; sessionId: string }) {
  const t = useT();
  // Agent 提交的完整方案是多行 Markdown，单行的是计划标题。
  const document = item.text?.includes("\n") ? item.text : undefined;
  return (
    <>
      <InfoRow icon={<ListChecksIcon />} title={item.text && !document ? t("plan.titleWithText", { text: item.text }) : t("plan.title")}>
        {item.steps.length > 0 && <PlanSteps wrap sessionId={sessionId} plan={item} />}
      </InfoRow>
      {document && <div className={cn(cardClass, "mt-1 p-3")}><Markdown id={item.id} text={document} /></div>}
    </>
  );
}

const agentButton = "flex w-full min-w-0 items-center gap-2 rounded-md px-3 py-2 text-left text-ui outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus";

export function SubagentRow({ item, sessionId, grouped }: { item: SubagentItem; sessionId: string; grouped?: boolean }) {
  const t = useT();
  const hostId = useSlice(sessionId, slice => slice.hostId);
  const agent = useApp(state => sessionRuntimeLabel(state, sessionId));
  const summary = subagentSummary(item);
  const name = item.agentName || summary || t("usage.subagent");
  const label = t("subagent.title", { status: t(`item.${item.status}`), summary: name });
  const facts = [
    item.toolCount !== undefined && t("subagent.tools", { count: item.toolCount }),
    item.durationMs !== undefined && elapsedText(item.durationMs),
    item.status !== "completed" && t(`item.${item.status}`),
  ].filter(Boolean).join(" · ");

  return (
    <button type="button" data-subagent className={cn(cardClass, agentButton, "@container")}
      title={summary || name} aria-label={[label, facts].filter(Boolean).join(" · ")} onClick={() => openSession(item.childSessionId, hostId)}>
      <HarnessMark name={agent} className="size-icon-toolbar shrink-0" />
      <span className="flex min-w-0 flex-1 items-center gap-3 @max-[340px]:flex-col @max-[340px]:items-stretch @max-[340px]:gap-0.5">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-fg">{name}</span>
          {grouped && item.agentName && summary && summary !== name && <span className="block truncate text-meta text-fg-muted">{summary}</span>}
        </span>
        {facts && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{facts}</span>}
      </span>
      {item.status === "completed" && <CheckIcon aria-hidden weight="bold" className="size-icon shrink-0 text-status-success" />}
      {item.status === "failed" && <XCircleIcon aria-hidden className="size-icon shrink-0 text-status-error" />}
      <CaretRightIcon aria-hidden className="size-icon-sm shrink-0 text-fg-subtle" />
    </button>
  );
}

export function SubagentsRow({ item, sessionId }: { item: SubagentsItem; sessionId: string }) {
  const t = useT();
  const [open, setOpen] = useExpanded(item.id);
  const harness = useApp(state => sessionRuntimeLabel(state, sessionId));
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className={cn(cardClass, agentButton, "group")}>
        <HarnessMark name={harness} className="size-icon-toolbar shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{t("subagent.completed", { count: item.agents.length })}</span>
        <CaretRightIcon aria-hidden className="size-icon-sm shrink-0 text-fg-subtle transition-transform group-data-[panel-open]:rotate-90" />
      </Collapsible.Trigger>
      <Fold>
        <div className="flex flex-col gap-1.5 pt-1.5">
          {item.agents.map(agent => <SubagentRow key={agent.id} item={agent} sessionId={sessionId} grouped />)}
        </div>
      </Fold>
    </Collapsible.Root>
  );
}

export function CompactionRow({ item }: { item: CompactionItem }) {
  const t = useT();
  const tokens =
    item.beforeTokens !== undefined && item.afterTokens !== undefined
      ? ` · ${item.beforeTokens} → ${item.afterTokens} tokens`
      : "";
  return (
    <InfoRow icon={<ArrowsInSimpleIcon />} title={`${t(`compaction.${item.status}`)}${tokens}`}>
      {item.summary}
    </InfoRow>
  );
}
