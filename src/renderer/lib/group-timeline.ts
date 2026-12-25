// 把会话条目整理成消息流要显示的行：连续的思考和工具合成一行步骤，轮次结束后附上改动文件。
import type { AgentMessageItem, ReasoningItem, SessionItem, ToolItem, UserMessageItem } from "@tenonade/protocol";

export type StepItem = ToolItem | ReasoningItem;
export type StepsItem = { type: "steps"; id: string; steps: StepItem[] };
export type ReplyItem = {
  type: "reply";
  id: string;
  message: AgentMessageItem;
  /** 一轮结束后的最后一条回复，latest 表示它属于最后一轮。 */
  end?: "turn" | "latest";
  /** 接在回复后面的改动卡，内容是这一轮带改动的工具调用。 */
  edits: ToolItem[];
};
/** 一轮的最后不是回复时，改动卡单独占一行。 */
export type ChangesItem = { type: "changes"; id: string; edits: ToolItem[] };
export type ThreadItem = Exclude<SessionItem, StepItem | AgentMessageItem> | StepsItem | ReplyItem | ChangesItem;

/** 已完成的回复显示操作栏和轮次统计。中断的一轮，用时先写在末尾那行，之后留在这条回复下面。 */
export const replyShowsStats = (message: AgentMessageItem) => message.status === "completed" && !!message.text;

export const hasChanges = (item: SessionItem): item is ToolItem =>
  item.type === "tool" && item.status === "completed" && item.content.some((content) => content.type === "diff");

/** 用户自己写的话。回答提问卡的内容显示在卡上，这里只取另写的。 */
export const spokenText = ({ text, answersTo }: UserMessageItem) => (answersTo ? answersTo.text ?? "" : text);

/** activeTurnId 是还在进行的一轮，它的改动卡和回复操作等结束后再出现。 */
export function groupTimeline(items: readonly SessionItem[], activeTurnId?: string): ThreadItem[] {
  const out: ThreadItem[] = [];
  let turnId: string | undefined;
  let edits: ToolItem[] = [];
  let reply: ReplyItem | undefined;

  const endTurn = (latest: boolean) => {
    if (turnId !== undefined && turnId !== activeTurnId) {
      if (reply) reply.end = latest ? "latest" : "turn";
      if (edits.length > 0) {
        if (reply && out.at(-1) === reply) reply.edits = edits;
        else out.push({ type: "changes", id: `changes:${turnId}`, edits });
      }
    }
    edits = [];
    reply = undefined;
  };

  for (const item of items) {
    if (item.turnId !== undefined && item.turnId !== turnId) {
      endTurn(false);
      turnId = item.turnId;
    }
    if (hasChanges(item)) edits.push(item);
    if (item.type === "tool" || item.type === "reasoning") {
      const last = out.at(-1);
      if (last?.type === "steps" && last.steps[0]!.turnId === item.turnId) last.steps.push(item);
      else out.push({ type: "steps", id: `steps:${item.id}`, steps: [item] });
    } else if (item.type === "agentMessage") {
      // 刚开始、还没有文字的回复不占行，也不打断步骤。
      if (!item.text) continue;
      reply = { type: "reply", id: item.id, message: item, edits: [] };
      out.push(reply);
    } else if (item.type !== "userMessage" || spokenText(item) || item.attachments) out.push(item);
  }
  endTurn(true);
  return out;
}

const turnOf = (item: ThreadItem) =>
  item.type === "steps" ? item.steps[0]!.turnId : item.type === "reply" ? item.message.turnId : item.type === "changes" ? item.edits[0]!.turnId : item.turnId;

/** 每一行是否另起一张卡片。一轮一张，话题交回主对话的结论单独一张。不属于任何一轮的条目跟着上一行。 */
export function cardStarts(items: readonly ThreadItem[], sessionId: string): boolean[] {
  const alone = (item: ThreadItem | undefined) => item?.type === "topicResult" && item.topicSessionId !== sessionId;
  let turnId: string | undefined;
  return items.map((item, at) => {
    const next = turnOf(item) ?? turnId;
    const changed = next !== turnId;
    turnId = next;
    return changed || alone(item) || alone(items[at - 1]);
  });
}

const same = (a: unknown, b: unknown) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, at) => value === b[at]));

/** 每次整理都会产生新的行对象，用内容判断一行有没有变，没变的行不重新渲染。 */
export function sameRow(a: ThreadItem, b: ThreadItem): boolean {
  if (a === b) return true;
  if (a.type !== b.type || !["steps", "reply", "changes"].includes(a.type)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key as keyof ThreadItem], b[key as keyof ThreadItem]));
}
