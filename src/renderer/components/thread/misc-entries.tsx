import type {
  CompactionItem, NoticeItem, PlanItem, PluginActivityItem, SubagentItem,
} from "@tenonade/protocol";
import { ArrowsInSimpleIcon, InfoIcon, ListChecksIcon, PuzzlePieceIcon, RobotIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { sessionHost, pluginName, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { Markdown } from "./markdown";
import { PlanSteps } from "./plan-steps";
import { cardClass, InfoRow } from "./row";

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
  // 助手提交的完整方案是多行 Markdown，单行的是计划标题。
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

export function SubagentRow({ item }: { item: SubagentItem }) {
  const t = useT();
  // 取不到任务原文时只有失败原因。
  const summary = item.task.split("\n", 1)[0] || item.reason;
  return <InfoRow icon={<RobotIcon />} title={t("subagent.title", { status: t(`item.${item.status}`), summary: summary ?? "" })} />;
}

export function CompactionRow({ item }: { item: CompactionItem }) {
  const t = useT();
  const tokens =
    item.beforeTokens !== undefined && item.afterTokens !== undefined
      ? ` · ${item.beforeTokens} → ${item.afterTokens} tokens`
      : "";
  return (
    <InfoRow icon={<ArrowsInSimpleIcon />} title={`${t(item.status === "running" ? "compaction.running" : "compaction.done")}${tokens}`}>
      {item.summary}
    </InfoRow>
  );
}
