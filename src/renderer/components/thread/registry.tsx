// 条目注册表：消息流的行类型 → 渲染组件。新增行类型时在这里登记。
import { memo, type ComponentType } from "react";
import { sameRow, type ThreadItem } from "@/lib/group-timeline";
import { ApprovalRow } from "./approval-card";
import { ChangesRow } from "./changes-card";
import { ContextRefreshRow } from "./context-refresh";
import { DelegationCard, HandoffRow } from "./delegation-entries";
import { MessageEntry, ReplyEntry } from "./message-entry";
import { CompactionRow, ErrorCard, NoticeRow, PlanBlock, PluginActivityRow, SubagentRow } from "./misc-entries";
import { QuestionBatchCard } from "./question-batch";
import { QuestionCard } from "./question-card";
import { StepsRow } from "./steps";
import { TopicProposal, TopicResult } from "./topic-entries";

type EntryProps<K extends ThreadItem["type"]> = { item: Extract<ThreadItem, { type: K }>; sessionId: string };

const entryRegistry: { [K in ThreadItem["type"]]: ComponentType<EntryProps<K>> } = {
  userMessage: MessageEntry,
  reply: ReplyEntry,
  steps: StepsRow,
  changes: ChangesRow,
  plan: PlanBlock,
  pluginActivity: PluginActivityRow,
  subagent: SubagentRow,
  delegation: DelegationCard,
  handoff: HandoffRow,
  compaction: CompactionRow,
  contextRefresh: ContextRefreshRow,
  error: ErrorCard,
  notice: NoticeRow,
  approval: ApprovalRow,
  question: QuestionCard,
  questionBatch: QuestionBatchCard,
  topicProposal: TopicProposal,
  topicResult: TopicResult,
};

/** 与上一行的间距：用户说的话前面空得多一些，紧挨着的次要条目靠近一些。 */
const SMALL: ReadonlySet<ThreadItem["type"]> = new Set(["steps", "approval", "pluginActivity", "subagent", "compaction", "contextRefresh", "notice", "plan"]);
function gapClass(type: ThreadItem["type"], previous: ThreadItem["type"] | undefined): string {
  if (!previous) return "";
  if (type === "userMessage") return "pt-5.5";
  if (SMALL.has(type)) return SMALL.has(previous) ? "pt-0.5" : "pt-2";
  return previous === "steps" ? "pt-2" : "pt-3.5";
}

export const ThreadRow = memo(function ThreadRow({ item, previous, sessionId }: {
  item: ThreadItem; previous: ThreadItem["type"] | undefined; sessionId: string;
}) {
  const Entry = entryRegistry[item.type] as ComponentType<{ item: ThreadItem; sessionId: string }>;
  return (
    <div className={`tn-lane ${gapClass(item.type, previous)}`}>
      <Entry item={item} sessionId={sessionId} />
    </div>
  );
}, (a, b) => a.sessionId === b.sessionId && a.previous === b.previous && sameRow(a.item, b.item));
