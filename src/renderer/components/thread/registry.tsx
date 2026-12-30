// 条目注册表：消息流的行类型 → 渲染组件。新增行类型时在这里登记。
import { memo, type ComponentType, type ReactNode } from "react";
import { CheckCircleIcon, ListChecksIcon, NotePencilIcon } from "@/components/ui/icons.gen";
import { useSlice } from "@/state/store";
import { openNote } from "@/state/workbench";
import { useT } from "@/i18n";
import { dayText } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { sameRow, type ThreadItem } from "@/lib/group-timeline";
import { ArtifactCard } from "./artifact-card";
import { ApprovalRow } from "./approval-card";
import { ChangesRow } from "./changes-card";
import { ContextRefreshCard } from "./context-refresh";
import { DelegationsRow } from "./delegation-entries";
import { ForkMark } from "./fork-mark";
import { HandoffCard, HandoffTo } from "./handoff-entries";
import { MessageEntry, ReplyEntry } from "./message-entry";
import { CompactionRow, NoticeRow, PlanBlock, PluginActivityRow, SubagentRow } from "./misc-entries";
import { QuestionBatchCard } from "./question-batch";
import { QuestionCard } from "./question-card";
import { InfoRow, WallNote } from "./row";
import { StepsRow } from "./steps";
import { TopicProposal, TopicResult } from "./topic-entries";
import { ErrorCard, TurnEnd } from "./turn-end";

type EntryProps<K extends ThreadItem["type"]> = { item: Extract<ThreadItem, { type: K }>; sessionId: string; live?: boolean | undefined };

function WorkbenchEvent({ item, sessionId }: EntryProps<"todosCreated"> | EntryProps<"todoCompleted"> | EntryProps<"noteSaved">) {
  const t = useT();
  const hostId = useSlice(sessionId, slice => slice.hostId);
  if (item.type === "todosCreated") return <InfoRow icon={<ListChecksIcon />} title={t("workbench.created")}>
    {item.todos.map(todo => todo.title).join("\n")}
  </InfoRow>;
  if (item.type === "todoCompleted") return <InfoRow icon={<CheckCircleIcon />} title={t("workbench.completed")}>{item.todo.title}</InfoRow>;
  return <InfoRow icon={<NotePencilIcon />} title={t("workbench.savedNote") + " · " + item.title}
    onOpen={hostId ? () => openNote(hostId, item.noteId) : undefined} />;
}

const entryRegistry: { [K in Exclude<ThreadItem["type"], "turnEnd" | "userMessage">]: ComponentType<EntryProps<K>> } = {
  artifact: ArtifactCard,
  todosCreated: WorkbenchEvent,
  todoCompleted: WorkbenchEvent,
  noteSaved: WorkbenchEvent,
  reply: ReplyEntry,
  steps: StepsRow,
  changes: ChangesRow,
  plan: PlanBlock,
  pluginActivity: PluginActivityRow,
  subagent: SubagentRow,
  delegations: DelegationsRow,
  handoff: HandoffCard,
  handoffTo: HandoffTo,
  compaction: CompactionRow,
  contextRefresh: ContextRefreshCard,
  error: ErrorCard,
  notice: NoticeRow,
  approval: ApprovalRow,
  question: QuestionCard,
  questionBatch: QuestionBatchCard,
  topicProposal: TopicProposal,
  topicResult: TopicResult,
  fork: ForkMark,
};

/** 与卡片里上一行的间距：紧挨着的次要条目靠近一些。 */
const SMALL: ReadonlySet<ThreadItem["type"]> = new Set(["steps", "approval", "pluginActivity", "compaction", "notice", "plan"]);
function gapClass(type: ThreadItem["type"], previous: ThreadItem["type"]): string {
  if (SMALL.has(type)) return SMALL.has(previous) ? "pt-1" : "pt-2";
  return previous === "steps" && type !== "turnEnd" ? "pt-2" : "pt-3";
}

/** 自带底色的块贴着卡片边缘时，与四边等距；文字行自带行高，少留一些。 */
const BLOCK: ReadonlySet<ThreadItem["type"]> = new Set(["artifact", "changes", "subagent", "delegations", "error", "topicProposal", "topicResult", "contextRefresh", "handoff"]);

export interface RowPlace {
  /** 卡片里的上一行，undefined 表示它是卡片的第一行。 */
  previous?: ThreadItem["type"];
  /** 是卡片的最后一行。 */
  last?: boolean;
  /** 直接放在背景上，不在卡片里：用户说的话、交给了哪个对话和分叉点。 */
  bare?: boolean;
  /** 这一行前面写日期，值是当天零点。 */
  day?: number;
  /** 消息流末尾还没做完的一段步骤，由它显示这一轮正在做什么。 */
  live?: boolean;
}

/** 消息流的一行。一轮的内容各占一行，长对话才能只渲染看得见的部分；底、圆角和阴影由 .tn-card 拼成完整的一张卡。 */
export const ThreadRow = memo(function ThreadRow({ item, sessionId, previous, last, bare, day, live }: RowPlace & { item: ThreadItem; sessionId: string }) {
  useT();
  // 别处发来的消息和话题交回的结论独立成卡，不跟着回复一起去底。
  const incoming = item.type === "userMessage" || (item.type === "topicResult" && item.topicSessionId !== sessionId);
  const card = (body: ReactNode) => (
    <div data-first={!previous || undefined} data-last={last || undefined} className={cn(
      "tn-card px-4", !incoming && "tn-reply", item.type === "reply" && !previous && last && "tn-reply-only",
      previous ? gapClass(item.type, previous) : BLOCK.has(item.type) ? "pt-4" : "pt-3",
      last && (BLOCK.has(item.type) ? "pb-4" : "pb-3"),
    )}>{body}</div>
  );
  // 失败说明仍是卡片的最后一段。操作和用量紧跟卡片，在同一虚拟行里绘制。
  if (item.type === "turnEnd") return (
    <div className={cn("tn-lane", !bare && !previous && "pt-2")}>
      <TurnEnd item={item} sessionId={sessionId} wrapFailure={card} />
    </div>
  );
  // 来源卡由 MessageEntry 自行把主体包进 .tn-card，以便将复制与时间放到卡片外部下方。
  if (item.type === "userMessage") return (
    <div className={cn("tn-lane", !previous && "pt-2")}>
      {day !== undefined && <div className="pb-2"><WallNote>{dayText(day)}</WallNote></div>}
      <MessageEntry item={item} sessionId={sessionId} wrapCard={bare ? undefined : card} />
    </div>
  );
  const Entry = entryRegistry[item.type] as ComponentType<{ item: ThreadItem; sessionId: string; live?: boolean | undefined }>;
  const entry = <Entry item={item} sessionId={sessionId} live={live} />;
  return (
    <div className={cn("tn-lane", !previous && "pt-2")}>
      {day !== undefined && <div className="pb-2"><WallNote>{dayText(day)}</WallNote></div>}
      {bare ? entry : card(entry)}
    </div>
  );
}, (a, b) => a.sessionId === b.sessionId && a.previous === b.previous && a.last === b.last && a.bare === b.bare && a.day === b.day && a.live === b.live && sameRow(a.item, b.item));
