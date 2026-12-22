// 会话行尾 StatusSlot 的状态。一次只显示一种，按优先级取第一个成立的。
import { hasBackgroundWork, type SessionSlice } from "../state/session-reducer";

export type RowStatus = "waiting" | "error" | "running" | "interrupted" | "background" | "starting" | "unread" | "idle";

export interface RowFacts {
  /** 有待处理的审批或提问。 */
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
}

export function deriveRowStatus(facts: RowFacts): RowStatus {
  if (facts.waiting) return "waiting";
  if (facts.failed) return "error";
  if (facts.running) return "running";
  if (facts.interrupted) return "interrupted";
  if (facts.background) return "background";
  if (facts.starting) return "starting";
  if (facts.unread) return "unread";
  return "idle";
}

/** 从会话状态取出 deriveRowStatus 需要的事实。readSeq 是用户上次看过这个会话时的 cursor。 */
export function rowFacts(slice: SessionSlice, readSeq: number): RowFacts {
  const running = slice.activeTurnId !== undefined;
  const ended = !running ? slice.lastTurn : undefined;
  return {
    waiting: slice.pendingRequests.length > 0,
    failed: ended?.status === "failed",
    running,
    interrupted: ended?.status === "cancelled",
    background: hasBackgroundWork(slice),
    starting: !slice.runStarted || slice.sending,
    unread: ended?.status === "completed" && ended.seq > readSeq,
  };
}

/** 任务为什么需要用户：有待答的请求，或最近一轮失败而用户还没看过。看过的失败只在行上保留出错标记。 */
export function needOf(slice: SessionSlice, readSeq: number): "waiting" | "error" | undefined {
  const { waiting, failed } = rowFacts(slice, readSeq);
  if (waiting) return "waiting";
  return failed && slice.lastTurn!.seq > readSeq ? "error" : undefined;
}
