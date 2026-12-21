// 条目注册表：时间线条目类型 → 渲染组件。新增条目类型时在这里登记。
import type { ComponentType } from "react";
import type { ThreadItem } from "@/lib/group-timeline";
import { ApprovalCard } from "./approval-card";
import { DelegationCard, HandoffRow } from "./delegation-entries";
import { MessageEntry } from "./message-entry";
import { CompactionRow, NoticeRow, PlanBlock, PluginActivityRow, QuestionCard, ReasoningRow, SubagentRow } from "./misc-entries";
import { ToolCard, ToolGroup } from "./tool-card";

type EntryProps<K extends ThreadItem["type"]> = { item: Extract<ThreadItem, { type: K }>; sessionId: string };

export const entryRegistry: { [K in ThreadItem["type"]]: ComponentType<EntryProps<K>> } = {
  userMessage: MessageEntry,
  agentMessage: MessageEntry,
  reasoning: ReasoningRow,
  plan: PlanBlock,
  pluginActivity: PluginActivityRow,
  tool: ToolCard,
  "tool-group": ToolGroup,
  subagent: SubagentRow,
  delegation: DelegationCard,
  handoff: HandoffRow,
  compaction: CompactionRow,
  error: NoticeRow,
  notice: NoticeRow,
  approval: ApprovalCard,
  question: QuestionCard,
};

export function ThreadRow({ item, sessionId }: { item: ThreadItem; sessionId: string }) {
  const Entry = entryRegistry[item.type] as ComponentType<{ item: ThreadItem; sessionId: string }>;
  return <Entry item={item} sessionId={sessionId} />;
}
