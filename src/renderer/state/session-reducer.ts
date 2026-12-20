// 单个会话的事件 reducer：按条目折叠协议事件，得到界面要用的时间线和状态。纯函数，不依赖 React。
import {
  applyItemDelta,
  type DelegationState,
  type EndStatus,
  type Session,
  type SessionEvent,
  type SessionItem,
  type Snapshot,
} from "@tenonade/protocol";

export interface SessionSlice {
  id: string;
  session?: Session;
  cursor: number;
  /** 按条目首次出现的顺序排列，每个条目 ID 只占一个位置。 */
  items: SessionItem[];
  /** item.id → items 中的下标。 */
  index: Record<string, number>;
  runStarted: boolean;
  activeTurnId?: string;
  /** 已发出 SendTurn、还没收到 TurnStarted。 */
  sending: boolean;
  lastTurn?: { status: EndStatus; reason?: string; seq: number };
  /** 待回答的审批和提问条目 ID。 */
  pendingRequests: string[];
  delegations: Record<string, { revision: number; state: DelegationState }>;
  usage?: { inputTokens: number; outputTokens: number };
}

export function emptySlice(id: string): SessionSlice {
  return {
    id,
    cursor: 0,
    items: [],
    index: {},
    runStarted: false,
    sending: false,
    pendingRequests: [],
    delegations: {},
  };
}

/** 新条目追加到末尾，已有条目在原位置整条替换。 */
function put(slice: SessionSlice, item: SessionItem): SessionSlice {
  const at = slice.index[item.id];
  const items = slice.items.slice();
  let index = slice.index;
  if (at === undefined) {
    index = { ...index, [item.id]: items.length };
    items.push(item);
  } else {
    items[at] = item;
  }
  let pendingRequests = slice.pendingRequests;
  if (item.type === "approval" || item.type === "question") {
    pendingRequests = pendingRequests.filter((id) => id !== item.id);
    if (item.status === "pending") pendingRequests = [...pendingRequests, item.id];
  }
  return { ...slice, items, index, pendingRequests };
}

export function reduceSession(slice: SessionSlice, event: SessionEvent): SessionSlice {
  return { ...applyEvent(slice, event), cursor: Math.max(slice.cursor, event.seq) };
}

function applyEvent(slice: SessionSlice, event: SessionEvent): SessionSlice {
  switch (event.type) {
    case "SessionCreated":
      return { ...slice, session: event.session };
    case "RunStarted":
      return { ...slice, runStarted: true };
    case "RunEnded": {
      if (event.status !== "failed") return slice;
      // 轮次内已写过同样的错误条目时不再重复显示。
      const message = event.reason ?? "运行失败";
      const last = slice.items.at(-1);
      if (last?.type === "error" && last.message === message) return slice;
      return put(slice, { type: "error", id: `local:run:${event.runId}`, status: "failed", message, retryable: false });
    }
    case "TurnStarted":
      return { ...slice, activeTurnId: event.turn.id, sending: false };
    case "TurnEnded":
      return {
        ...slice,
        activeTurnId: slice.activeTurnId === event.turnId ? undefined : slice.activeTurnId,
        lastTurn: { status: event.status, seq: event.seq, ...(event.reason ? { reason: event.reason } : {}) },
      };
    case "ItemAdded":
    case "ItemUpdated":
      return put(slice, event.item);
    case "ItemDelta": {
      const at = slice.index[event.itemId];
      // 条目类型未知时 ItemAdded 已被解码成 unknown-event，它的增量也跳过。
      if (at === undefined) return slice;
      try {
        return put(slice, applyItemDelta(slice.items[at]!, event));
      } catch (error) {
        console.warn(`忽略无效的增量 ${event.sessionId}#${event.seq}`, error);
        return slice;
      }
    }
    case "HandoffStarted":
      return put(slice, { type: "notice", id: `local:handoff:${event.seq}`, status: "completed", text: `开始交接到 ${event.toRuntimeId}` });
    case "HandoffCompleted":
      return put(slice, { type: "notice", id: `local:handoff:${event.seq}`, status: "completed", text: "交接完成" });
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

/** 用快照重建会话：条目直接装入，实体给出会话、Run 和轮次状态，cursor 取快照的 cursor。 */
export function sliceFromSnapshot(snapshot: Snapshot): SessionSlice {
  let slice = emptySlice(snapshot.sessionId);
  for (const item of snapshot.items) slice = put(slice, item);
  const runIds = new Set<string>();
  for (const entity of snapshot.entities) {
    if (entity.type === "Session" && entity.id === snapshot.sessionId) slice.session = entity;
    if (entity.type === "Run" && entity.sessionId === snapshot.sessionId) runIds.add(entity.id);
  }
  const turns = snapshot.entities.filter((entity) => entity.type === "Turn" && runIds.has(entity.runId));
  const turn = turns.at(-1);
  if (turn?.type === "Turn") {
    if (turn.status === "running") slice.activeTurnId = turn.id;
    else slice.lastTurn = { status: turn.status, seq: snapshot.cursor, ...(turn.reason ? { reason: turn.reason } : {}) };
  }
  for (const event of snapshot.delegations ?? []) slice = reduceSession(slice, event);
  if (snapshot.usage) slice = reduceSession(slice, snapshot.usage);
  return { ...slice, runStarted: runIds.size > 0, cursor: snapshot.cursor };
}

const BUSY_DELEGATION: DelegationState[] = ["queued", "accepted", "running", "awaiting_input", "reported"];

export function hasBackgroundWork(slice: SessionSlice): boolean {
  return Object.values(slice.delegations).some((d) => BUSY_DELEGATION.includes(d.state));
}
