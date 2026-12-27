// 会话行尾 StatusSlot 的状态。一次只显示一种，按优先级取第一个成立的。
import type { Outbox } from "../state/outbox";
import { hasBackgroundWork, type SessionSlice } from "../state/session-reducer";

export type RowStatus = "waiting" | "error" | "running" | "interrupted" | "background" | "starting" | "unread" | "stale" | "idle";

export interface RowFacts {
  /** 有待处理的审批、提问或提问卡。 */
  waiting: boolean;
  /** 最近一轮失败。 */
  failed: boolean;
  /** 有正在进行的一轮。 */
  running: boolean;
  /** 最近一轮被中断。 */
  interrupted: boolean;
  /** 有仍在进行的委派等后台工作。 */
  background: boolean;
  /** Runtime 还没启动，或消息已发出、这一轮还没开始。 */
  starting: boolean;
  /** 有用户还没看过的已完成回复。 */
  unread: boolean;
  /** 提醒时间到了，用户还没看过。 */
  due?: boolean;
}

export function deriveRowStatus(facts: RowFacts): RowStatus {
  if (facts.waiting) return "waiting";
  if (facts.due && !facts.running) return "unread";
  if (facts.failed) return "error";
  if (facts.running) return "running";
  if (facts.background) return "background";
  if (facts.interrupted) return "interrupted";
  if (facts.starting) return "starting";
  if (facts.unread) return "unread";
  return "idle";
}

/** 收起的一组任务里要让人看到的状态，先列最要紧的。 */
const URGENT = ["waiting", "error", "running", "background", "starting", "unread"] as const;

export const mostUrgent = (statuses: (RowStatus | undefined)[]) => URGENT.find((status) => statuses.includes(status));

/** daemon 在发卡轮结束前会挂起请求，已排队和等回执的回答都不再待答。 */
export function pendingBatch(slice: SessionSlice, box?: Outbox) {
  const { openBatch } = slice;
  return openBatch && !box?.items.some((item) => item.answers?.itemId === openBatch) ? openBatch : undefined;
}

// 导入的历史在每台电脑上都算已读，续聊会另起一个 Run。
function importedTurn({ latestTurn, session }: SessionSlice) {
  return !!session?.importedRunId && latestTurn?.runId === session.importedRunId;
}

/** 从会话状态取出 deriveRowStatus 需要的事实。readSeq 是用户上次看过这个会话时的 cursor。后台工作要遍历历史条目，可以先不查。 */
export function rowFacts(slice: SessionSlice, readSeq: number, background = hasBackgroundWork(slice), box?: Outbox): RowFacts {
  const running = slice.activeTurnId !== undefined;
  const ended = !running ? slice.lastTurn : undefined;
  return {
    waiting: slice.pendingRequests.length > 0 || !!pendingBatch(slice, box),
    failed: ended?.status === "failed",
    running,
    interrupted: ended?.status === "cancelled",
    background,
    starting: !slice.runStarted || slice.sending,
    unread: ended?.status === "completed" && ended.seq > readSeq && !importedTurn(slice),
  };
}

/** 有后台工作时改为显示 background 的状态，其余状态不用查后台工作。 */
export const belowBackground = (status: RowStatus) => status === "interrupted" || status === "starting" || status === "unread" || status === "idle";

function reviewing(slice: SessionSlice, id: string) {
  const item = slice.items[slice.index[id]!];
  return item?.type === "approval" && item.reviewingSession;
}

/** 单个条目现在是否轮到用户处理。 */
export function waitsForUser(slice: SessionSlice, id: string): boolean {
  return slice.openBatch === id || (slice.pendingRequests.includes(id) && !reviewing(slice, id));
}

/** 任务为什么需要用户：有待答的请求（上级 Agent 正在判断的审批不算）或提问卡，或最近一轮失败而用户还没看过。看过的失败只在行上保留出错标记。 */
export function needOf(slice: SessionSlice, readSeq: number, box?: Outbox): "waiting" | "error" | undefined {
  if (pendingBatch(slice, box) || slice.pendingRequests.some((id) => !reviewing(slice, id))) return "waiting";
  const { activeTurnId, lastTurn } = slice;
  return activeTurnId === undefined && lastTurn?.status === "failed" && lastTurn.seq > readSeq && !importedTurn(slice) ? "error" : undefined;
}
