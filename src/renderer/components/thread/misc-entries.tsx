import type {
  CompactionItem, ErrorItem, ItemStatus, NoticeItem, PlanItem, PluginActivityItem, SubagentItem,
} from "@tenonade/protocol";
import {
  ArrowsInSimpleIcon, CheckCircleIcon, CircleIcon, InfoIcon, ListChecksIcon, ProhibitIcon, PuzzlePieceIcon, RadioButtonIcon, RobotIcon, WarningIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { sessionHost, pluginName, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { Markdown } from "./markdown";
import { cardClass, InfoRow } from "./row";

export function NoticeRow({ item }: { item: NoticeItem }) {
  return <InfoRow icon={<InfoIcon />} title={<span className="selectable min-w-0 py-1 whitespace-pre-wrap">{item.text}</span>} />;
}

export function ErrorCard({ item }: { item: ErrorItem }) {
  return (
    <div className={cn(cardClass, "flex gap-2.5 px-3.5 py-2.5")}>
      <WarningIcon className="mt-0.5 size-icon-toolbar shrink-0 text-status-error" />
      <span className="selectable min-w-0 break-words whitespace-pre-wrap text-fg">{item.message}</span>
    </div>
  );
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

export const STEP_ICON: Record<ItemStatus, ReactNode> = {
  pending: <CircleIcon className="text-fg-disabled" />,
  running: <RadioButtonIcon className="text-link" />,
  completed: <CheckCircleIcon className="text-status-success" />,
  failed: <XCircleIcon className="text-status-error" />,
  cancelled: <ProhibitIcon className="text-fg-subtle" />,
};

export function PlanBlock({ item }: { item: PlanItem }) {
  const t = useT();
  // 助手提交的完整方案是多行 Markdown，单行的是计划标题。
  const document = item.text?.includes("\n") ? item.text : undefined;
  return (
    <>
      <InfoRow icon={<ListChecksIcon />} title={item.text && !document ? t("plan.titleWithText", { text: item.text }) : t("plan.title")}>
        {item.steps.length > 0 && (
          <ol className="space-y-1">
            {item.steps.map((step, at) => (
              <li key={at} className="flex gap-2 [&_svg]:mt-[3px] [&_svg]:size-icon [&_svg]:shrink-0">
                {STEP_ICON[step.status]}
                <span className="sr-only">{t(`item.${step.status}`)}</span>
                <span className={step.status === "running" ? "text-fg" : undefined}>{step.text}</span>
              </li>
            ))}
          </ol>
        )}
      </InfoRow>
      {document && <div className={cn(cardClass, "mt-1 px-4 py-3")}><Markdown id={item.id} text={document} /></div>}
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
