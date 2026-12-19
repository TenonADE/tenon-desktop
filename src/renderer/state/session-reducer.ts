// 单个会话的事件 reducer：把协议事件折叠成界面要用的时间线和状态。纯函数，不依赖 React。
import type {
  ApprovalDecision,
  DelegationState,
  EndStatus,
  Session,
  SessionEvent,
  Snapshot,
} from "@tenonade/protocol";

export type MessageEntry = {
  kind: "message";
  key: string;
  role: "user" | "assistant";
  text: string;
  streaming: boolean;
};
export type ToolEntry = {
  kind: "tool";
  key: string;
  toolCallId: string;
  name: string;
  input?: string;
  output?: string;
  status: "running" | "success" | "failed";
};
export type ApprovalEntry = {
  kind: "approval";
  key: string;
  approvalId: string;
  prompt: string;
  decision?: ApprovalDecision;
};
export type QuestionEntry = {
  kind: "question";
  key: string;
  questionId: string;
  prompt: string;
  options?: string[];
  answer?: string;
};
export type NoticeEntry = { kind: "notice"; key: string; tone: "info" | "error"; text: string };
export type TimelineEntry = MessageEntry | ToolEntry | ApprovalEntry | QuestionEntry | NoticeEntry;

export interface SessionSlice {
  id: string;
  session?: Session;
  cursor: number;
  entries: TimelineEntry[];
  /** entry.key → entries 中的下标。 */
  index: Record<string, number>;
  runStarted: boolean;
  activeTurnId?: string;
  /** 已发出 SendTurn、还没收到 TurnStarted。 */
  sending: boolean;
  lastTurn?: { status: EndStatus; reason?: string; seq: number };
  pendingApprovals: string[];
  pendingQuestions: string[];
  delegations: Record<string, { revision: number; state: DelegationState }>;
  usage?: { inputTokens: number; outputTokens: number };
}

export function emptySlice(id: string): SessionSlice {
  return {
    id,
    cursor: 0,
    entries: [],
    index: {},
    runStarted: false,
    sending: false,
    pendingApprovals: [],
    pendingQuestions: [],
    delegations: {},
  };
}

function add(slice: SessionSlice, entry: TimelineEntry): SessionSlice {
  if (entry.key in slice.index) return update(slice, entry.key, () => entry);
  return {
    ...slice,
    entries: [...slice.entries, entry],
    index: { ...slice.index, [entry.key]: slice.entries.length },
  };
}

function update<E extends TimelineEntry>(slice: SessionSlice, key: string, change: (entry: E) => E): SessionSlice {
  const at = slice.index[key];
  if (at === undefined) return slice;
  const entries = slice.entries.slice();
  entries[at] = change(entries[at] as E);
  return { ...slice, entries };
}

const without = (list: string[], id: string) => list.filter((item) => item !== id);

export function reduceSession(slice: SessionSlice, event: SessionEvent): SessionSlice {
  return { ...applyEvent(slice, event), cursor: Math.max(slice.cursor, event.seq) };
}

function applyEvent(slice: SessionSlice, event: SessionEvent): SessionSlice {
  switch (event.type) {
    case "SessionCreated":
      return { ...slice, session: event.session };
    case "RunStarted":
      return { ...slice, runStarted: true };
    case "RunEnded":
      return event.status === "failed"
        ? add(slice, { kind: "notice", key: `run:${event.runId}`, tone: "error", text: event.reason ?? "运行失败" })
        : slice;
    case "TurnStarted":
      return add(
        { ...slice, activeTurnId: event.turn.id, sending: false },
        { kind: "message", key: `user:${event.turn.id}`, role: "user", text: event.turn.text, streaming: false },
      );
    case "TurnEnded": {
      let next: SessionSlice = {
        ...slice,
        activeTurnId: slice.activeTurnId === event.turnId ? undefined : slice.activeTurnId,
        lastTurn: { status: event.status, seq: event.seq, ...(event.reason ? { reason: event.reason } : {}) },
      };
      // 这一轮里还在流式输出的消息、还在运行的工具都随轮次结束。
      const entries = next.entries.map((entry) => {
        if (entry.kind === "message" && entry.streaming) return { ...entry, streaming: false };
        if (entry.kind === "tool" && entry.status === "running") return { ...entry, status: "failed" as const };
        return entry;
      });
      next = { ...next, entries };
      if (event.status === "failed") {
        next = add(next, { kind: "notice", key: `turn:${event.turnId}`, tone: "error", text: event.reason ?? "这一轮失败了" });
      }
      return next;
    }
    case "TextDelta": {
      const key = `msg:${event.messageId}`;
      if (key in slice.index) {
        return update<MessageEntry>(slice, key, (entry) => ({ ...entry, text: entry.text + event.delta }));
      }
      return add(slice, { kind: "message", key, role: "assistant", text: event.delta, streaming: true });
    }
    case "MessageFinal": {
      // 用户消息已由 TurnStarted 显示。
      if (event.role === "user" && `user:${event.turnId}` in slice.index) return slice;
      return add(slice, {
        kind: "message",
        key: `msg:${event.messageId}`,
        role: event.role,
        text: event.text,
        streaming: false,
      });
    }
    case "ToolStarted":
      return add(slice, {
        kind: "tool",
        key: `tool:${event.toolCallId}`,
        toolCallId: event.toolCallId,
        name: event.name,
        status: "running",
        ...(event.input !== undefined ? { input: event.input } : {}),
      });
    case "ToolFinished":
      return update<ToolEntry>(slice, `tool:${event.toolCallId}`, (entry) => ({
        ...entry,
        status: event.success ? "success" : "failed",
        ...(event.output !== undefined ? { output: event.output } : {}),
      }));
    case "ApprovalRequested":
      return add(
        { ...slice, pendingApprovals: [...without(slice.pendingApprovals, event.approvalId), event.approvalId] },
        { kind: "approval", key: `approval:${event.approvalId}`, approvalId: event.approvalId, prompt: event.prompt },
      );
    case "ApprovalDecided":
      return update<ApprovalEntry>(
        { ...slice, pendingApprovals: without(slice.pendingApprovals, event.approvalId) },
        `approval:${event.approvalId}`,
        (entry) => ({ ...entry, decision: event.decision }),
      );
    case "QuestionAsked":
      return add(
        { ...slice, pendingQuestions: [...without(slice.pendingQuestions, event.questionId), event.questionId] },
        {
          kind: "question",
          key: `question:${event.questionId}`,
          questionId: event.questionId,
          prompt: event.prompt,
          ...(event.options ? { options: event.options } : {}),
        },
      );
    case "QuestionAnswered":
      return update<QuestionEntry>(
        { ...slice, pendingQuestions: without(slice.pendingQuestions, event.questionId) },
        `question:${event.questionId}`,
        (entry) => ({ ...entry, answer: event.answer }),
      );
    case "HandoffStarted":
      return add(slice, { kind: "notice", key: `handoff:${event.seq}`, tone: "info", text: `开始交接到 ${event.toRuntimeId}` });
    case "HandoffCompleted":
      return add(slice, { kind: "notice", key: `handoff:${event.seq}`, tone: "info", text: "交接完成" });
    case "UsageUpdated":
      return { ...slice, usage: { inputTokens: event.inputTokens, outputTokens: event.outputTokens } };
    case "DelegationStateChanged": {
      const known = slice.delegations[event.delegationId];
      if (known && known.revision >= event.revision) return slice;
      return {
        ...slice,
        delegations: { ...slice.delegations, [event.delegationId]: { revision: event.revision, state: event.state } },
      };
    }
    case "SnapshotRequired":
    case "unknown-event":
      return slice;
  }
}

/** 用快照重建会话：实体给出会话本身，事件按顺序折叠，cursor 取快照的 cursor。 */
export function sliceFromSnapshot(snapshot: Snapshot): SessionSlice {
  let slice = emptySlice(snapshot.sessionId);
  for (const entity of snapshot.entities) {
    if (entity.type === "Session" && entity.id === snapshot.sessionId) slice = { ...slice, session: entity };
  }
  for (const event of snapshot.events) slice = reduceSession(slice, event);
  return { ...slice, cursor: snapshot.cursor };
}

const BUSY_DELEGATION: DelegationState[] = ["queued", "accepted", "running", "awaiting_input", "reported"];

export function hasBackgroundWork(slice: SessionSlice): boolean {
  return Object.values(slice.delegations).some((d) => BUSY_DELEGATION.includes(d.state));
}
