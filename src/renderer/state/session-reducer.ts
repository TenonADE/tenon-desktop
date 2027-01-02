// 单个会话的事件 reducer：按条目折叠协议事件，得到界面要用的时间线和状态。纯函数，不依赖 React。
import {
  applyItemDelta,
  type DelegationState,
  type EndStatus,
  type Session,
  type SessionEvent,
  type SessionItem,
  type Snapshot,
  type Run,
  type Turn,
  type UsageUpdated,
} from "@tenonade/protocol";
import { LOCAL_HOST } from "../../shared/bridge";
import { t } from "../i18n";
import type { TurnEnd, TurnTime } from "../lib/usage";

export interface SessionSlice {
  id: string;
  /** 持有会话日志的电脑。远端 Run 不改变会话归属。 */
  hostId: string;
  session?: Session;
  /** 当前连接补推历史追平后，才允许自动发送队列或拉取建议。failed 是历史没读到，原因在 loadError。 */
  stream?: "listed" | "live" | "failed";
  loadError?: string;
  cursor: number;
  before?: string;
  loadingHistory?: boolean;
  historyFailed?: boolean;
  truncatedItems?: string[];
  /** 按条目首次出现的顺序排列，每个条目 ID 只占一个位置。 */
  items: SessionItem[];
  /** item.id → items 中的下标。 */
  index: Record<string, number>;
  runStarted: boolean;
  activeTurnId?: string;
  /** 桌面端看到当前这一轮开始的时间。补推或从快照恢复的轮次不知道何时开始，为 undefined。 */
  turnStartedAt?: number;
  /** 最近一轮开始或结束的时间，旧数据没有。 */
  activeAt?: number;
  /** 已发出 SendTurn、还没收到 TurnStarted。 */
  sending: boolean;
  /** 卡片上的回答已经收下、消息还没到，这时不能再答一次。 */
  cardSent?: { card: string; text: string }[];
  lastTurn?: TurnEnd & { seq: number };
  /** 待回答的审批、委派授权和提问条目 ID。 */
  pendingRequests: string[];
  /** 等用户处理的提问卡，最多一张。它不挡归档、忙碌判断和审批，所以不算待回答的请求。 */
  openBatch?: string;
  /** 当前原生会话最近一次报告的用量。 */
  usage?: Omit<UsageUpdated, "type" | "sessionId" | "seq" | "request"> & { requestModel?: string };
  /** 当前或最近一次 Run 的原生会话。 */
  nativeSessionId?: string;
  /** 每一轮的开始和结束时间，旧数据没有。 */
  turnTimes: Record<string, TurnTime>;
  /** 每一轮的结果，进行中的没有。 */
  turnEnds: Record<string, TurnEnd>;
  /** 工具调用的审批在什么时候有了结果：条目 ID → 时间。等待批准的时间不算进这一步的用时。 */
  decidedAt: Record<string, number>;
  /** 插件唤醒的轮次：turnId → 唤醒它的插件和本轮用量。 */
  pluginTurns: Record<string, PluginTurn>;
  /** 最近开始的一轮，它之后的 UsageUpdated 计入这一轮。 */
  latestTurn?: { id: string; runId: string };
  /** 在其他电脑上跑的 Run 用的是哪台、哪个 Agent，键是 runId。本机 Run 不记。 */
  runPeers: Record<string, NonNullable<TurnEnd["remote"]>>;
  /** 换了运行机器的轮次：turnId → peerId，回到本机为 null。会话第一轮在本机时不记。 */
  placeChanges: Record<string, string | null>;
}

const endOf = ({ status, reason, error }: TurnEnd, remote?: TurnEnd["remote"]): TurnEnd =>
  ({ status, ...(reason && { reason }), ...(error && { error }), ...(remote && { remote }) });

export interface Tokens {
  inputTokens: number;
  outputTokens: number;
}

export interface PluginTurn {
  pluginId: string;
  runId: string;
  /** 本轮开始前同一 Run 的累计用量。从快照恢复的历史轮次没有逐帧用量，为 undefined。 */
  base?: Tokens;
  /** 本轮用量：本轮最后一次 UsageUpdated 与 base 之差。 */
  tokens?: Tokens;
}

export function emptySlice(id: string, hostId: string = LOCAL_HOST): SessionSlice {
  return {
    id, hostId,
    cursor: 0,
    items: [],
    index: {},
    runStarted: false,
    sending: false,
    pendingRequests: [],
    pluginTurns: {},
    turnTimes: {},
    turnEnds: {},
    decidedAt: {},
    runPeers: {},
    placeChanges: {},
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
  if (item.type === "approval" || item.type === "question" || item.type === "delegation") {
    pendingRequests = pendingRequests.filter((id) => id !== item.id);
    const waiting = item.type === "delegation" ? item.delegation.state === "queued" &&
      item.delegation.permissionRequest && !item.delegation.permissionRequest.decision : item.status === "pending";
    if (waiting && !(item.type === "question" && item.submission)) pendingRequests = [...pendingRequests, item.id];
  }
  let { openBatch } = slice;
  if (item.type === "questionBatch") {
    if (item.status === "pending") openBatch = item.id;
    else if (openBatch === item.id) openBatch = undefined;
  }
  const decidedAt = item.type === "approval" && item.endedAt !== undefined
    ? { ...slice.decidedAt, [item.parentItemId]: item.endedAt } : slice.decidedAt;
  const truncatedItems = slice.truncatedItems?.filter(id => id !== item.id);
  return { ...slice, items, index, pendingRequests, openBatch, decidedAt, truncatedItems };
}

/** Run 失败时补一条错误。它的最后一轮已经写明失败时不再重复。 */
function runFailed(slice: SessionSlice, runId: string, reason: string | undefined): SessionSlice {
  const { latestTurn, turnEnds } = slice;
  if (latestTurn?.runId === runId && turnEnds[latestTurn.id]?.status === "failed") return slice;
  const message = reason ?? t("error.runFailed");
  return put(slice, { type: "error", id: `local:run:${runId}`, status: "failed", message, retryable: false });
}

export function reduceSession(slice: SessionSlice, event: SessionEvent): SessionSlice {
  return { ...applyEvent(slice, event), cursor: Math.max(slice.cursor, event.seq) };
}

const touch = (slice: SessionSlice, at: number | undefined): SessionSlice =>
  at !== undefined && at > (slice.activeAt ?? 0) ? { ...slice, activeAt: at } : slice;

/** 会话最近活动的时间，不知道时为 0。 */
export const activeAt = ({ activeAt: at = 0, session }: SessionSlice) => Math.max(at, session?.updatedAt ?? session?.createdAt ?? 0);

/** 实时到达的事件：另外记下轮次开始和活动的时间。补推的历史事件用 reduceSession。 */
export function receiveLive(slice: SessionSlice, event: SessionEvent, now: number): SessionSlice {
  const next = reduceSession(slice, event);
  if (event.type === "TurnStarted") return touch({ ...next, turnStartedAt: now }, now);
  return event.type === "TurnEnded" ? touch(next, now) : next;
}

function applyEvent(slice: SessionSlice, event: SessionEvent): SessionSlice {
  switch (event.type) {
    // 会话的当前属性（remote、插件绑定、无人值守、配置、Runtime）只取自完整实体，不从 Run 或 Turn 推断。
    case "SessionCreated":
    case "SessionUpdated":
      return { ...slice, session: event.session };
    case "RunStarted":
      return { ...addRun(slice, event.run), runStarted: true };
    case "RunEnded":
      return event.status === "failed" ? runFailed(slice, event.runId, event.reason) : slice;
    case "TurnStarted":
      return touch({ ...startTurn(slice, event.turn, true), activeTurnId: event.turn.id, turnStartedAt: undefined, sending: false }, event.turn.startedAt);
    case "TurnEnded": {
      const end = endOf(event, slice.latestTurn && slice.runPeers[slice.latestTurn.runId]);
      return touch({
        ...slice,
        turnTimes: { ...slice.turnTimes, [event.turnId]: { ...slice.turnTimes[event.turnId], endedAt: event.endedAt } },
        activeTurnId: slice.activeTurnId === event.turnId ? undefined : slice.activeTurnId,
        turnEnds: { ...slice.turnEnds, [event.turnId]: end },
        lastTurn: { ...end, seq: event.seq },
      }, event.endedAt);
    }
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
    case "UsageUpdated": {
      // 不是每次上报都带上下文占用，同一 Run 内沿用上次的。
      const previous = slice.usage?.runId === event.runId ? slice.usage : undefined;
      const { type: _type, sessionId: _session, seq: _seq, request, ...reported } = event;
      const usage = { ...previous,
        ...(reported.contextUsedTokens !== undefined && { context: undefined, contextReserveTokens: undefined, contextAutoCompactTokens: undefined }),
        ...reported, ...(request && !request.subagent && { requestModel: request.model }) };
      const id = slice.latestTurn?.id;
      const wake = id ? slice.pluginTurns[id] : undefined;
      if (!id || !wake?.base || wake.runId !== event.runId) return { ...slice, usage };
      const tokens = {
        inputTokens: usage.inputTokens - wake.base.inputTokens,
        outputTokens: usage.outputTokens - wake.base.outputTokens,
      };
      return { ...slice, usage, pluginTurns: { ...slice.pluginTurns, [id]: { ...wake, tokens } } };
    }
    // 无人值守的变化已随 SessionUpdated 到达，通知本身不再改状态。
    case "UnattendedChanged":
    case "SnapshotRequired":
    case "unknown-event":
      return slice;
  }
}

function addRun(slice: SessionSlice, run: Run): SessionSlice {
  const { nativeSessionId } = run;
  return {
    ...slice, nativeSessionId,
    // 换了原生会话，之前的占用和费用不再适用。
    ...(slice.nativeSessionId !== undefined && slice.nativeSessionId !== nativeSessionId && { usage: undefined }),
    ...(run.peerId && { runPeers: { ...slice.runPeers, [run.id]: { peerId: run.peerId, runtimeId: run.runtimeId } } }),
  };
}

/** 会话当前在哪台机器运行，取自 Session.remote。undefined 为本机。 */
export function currentPeer(slice: SessionSlice): string | undefined {
  return slice.session?.remote?.peerId;
}

/** 本轮在哪台机器跑：与上一轮不同时记下来。live 为 true 时以当前累计用量作为唤醒轮的起点。 */
function startTurn(slice: SessionSlice, turn: Turn, live: boolean): SessionSlice {
  const remote = slice.runPeers[turn.runId];
  const peer = remote?.peerId ?? null;
  const previous = slice.latestTurn ? (slice.runPeers[slice.latestTurn.runId]?.peerId ?? null) : null;
  const { startedAt, endedAt } = turn;
  let next: SessionSlice = {
    ...slice, latestTurn: { id: turn.id, runId: turn.runId }, turnTimes: { ...slice.turnTimes, [turn.id]: { startedAt, endedAt } },
  };
  if (turn.status !== "running") next = { ...next, turnEnds: { ...next.turnEnds, [turn.id]: endOf({ ...turn, status: turn.status }, remote) } };
  if (peer !== previous) next = { ...next, placeChanges: { ...next.placeChanges, [turn.id]: peer } };
  if (turn.origin?.kind !== "plugin") return next;
  const usage = slice.usage?.runId === turn.runId ? slice.usage : undefined;
  const wake: PluginTurn = {
    pluginId: turn.origin.pluginId, runId: turn.runId,
    ...(live ? { base: { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 } } : {}),
  };
  return { ...next, pluginTurns: { ...next.pluginTurns, [turn.id]: wake } };
}

/** 用快照重建会话：条目直接装入，实体给出会话、Run 和轮次状态，cursor 取快照的 cursor。previous 里同一轮的开始时间沿用。 */
export function sliceFromSnapshot(snapshot: Snapshot, previous?: SessionSlice): SessionSlice {
  let slice = emptySlice(snapshot.sessionId, previous?.hostId);
  for (const item of snapshot.outsideItems ?? []) slice = put(slice, item);
  for (const item of snapshot.items) slice = put(slice, item);
  slice.before = snapshot.before;
  slice.truncatedItems = snapshot.truncatedItems;
  const natives = new Map<string, string>();
  let lastRun: Run | undefined;
  for (const entity of snapshot.entities) {
    if (entity.type === "Session" && entity.id === snapshot.sessionId) slice.session = entity;
    if (entity.type === "Run" && entity.sessionId === snapshot.sessionId) {
      natives.set(entity.id, entity.nativeSessionId);
      slice = addRun(slice, entity);
      lastRun = entity;
    }
  }
  const turns = snapshot.entities.filter((entity) => entity.type === "Turn" && natives.has(entity.runId)) as Turn[];
  slice.activeAt = previous?.activeAt;
  for (const turn of turns) slice = touch(startTurn(slice, turn, false), turn.endedAt ?? turn.startedAt);
  // 更早失败的 Run 之后已有新内容，不在末尾再报一次。
  if (lastRun?.status === "failed") slice = runFailed(slice, lastRun.id, lastRun.reason);
  const turn = turns.at(-1);
  if (turn?.status === "running") {
    slice.activeTurnId = turn.id;
    if (previous?.activeTurnId === turn.id) slice.turnStartedAt = previous.turnStartedAt;
  }
  // 与逐条折叠一致：新一轮进行中时仍保留上一轮的结束状态。
  const ended = turns.findLast((entity): entity is Turn & { status: EndStatus } => entity.status !== "running");
  if (ended) {
    slice.lastTurn = { ...endOf(ended, slice.runPeers[ended.runId]), seq: snapshot.lastTurnEndedSeq ?? snapshot.cursor };
  }
  if (snapshot.usage && natives.get(snapshot.usage.runId) === slice.nativeSessionId) slice = reduceSession(slice, snapshot.usage);
  return { ...slice, runStarted: natives.size > 0, cursor: snapshot.cursor };
}

/** 对话占了模型上限的多少。没有数据，或换了 Run 还没上报时为 undefined。 */
export function contextOf({ usage, latestTurn }: SessionSlice): { used: number; limit: number } | undefined {
  if (!usage?.contextLimitTokens || usage.contextUsedTokens === undefined || (latestTurn && latestTurn.runId !== usage.runId)) return;
  return { used: usage.contextUsedTokens, limit: usage.contextLimitTokens };
}

/** 消息流里没有内容，也没有正在开始的一轮。 */
export const isBlank = ({ items, activeTurnId, sending }: SessionSlice) => !items.length && activeTurnId === undefined && !sending;

const BUSY_DELEGATION: DelegationState[] = ["queued", "accepted", "running", "awaiting_input", "reported"];

/** 原生后台命令或本会话派出的委派仍在运行。 */
export function hasBackgroundWork(slice: SessionSlice): boolean {
  return !!slice.session?.background || slice.items.some((item) => item.type === "delegation" && BUSY_DELEGATION.includes(item.delegation.state));
}

/** 加载更早的记录时，新事件继续留在现有时间线，窗口外条目移动到实际位置。 */
export function prependHistory(slice: SessionSlice, page: Snapshot): SessionSlice {
  const older = sliceFromSnapshot(page);
  const entries = [...page.outsideItems ?? [], ...page.items];
  const visible = new Set(entries.map(item => item.id));
  const boundary = slice.before ? slice.index[slice.before] ?? 0 : 0;
  const retained = (item: SessionItem) => !visible.has(item.id);
  const truncated = new Set(slice.truncatedItems);
  const items = [
    ...slice.items.slice(0, boundary).filter(retained),
    ...entries.map(item => {
      const previous = slice.items[slice.index[item.id]!];
      if (previous && !truncated.has(item.id)) return previous;
      if (page.truncatedItems?.includes(item.id)) truncated.add(item.id);
      else truncated.delete(item.id);
      return item;
    }),
    ...slice.items.slice(boundary).filter(retained),
  ];
  return { ...slice, items, before: page.before, loadingHistory: false, truncatedItems: [...truncated],
    index: Object.fromEntries(items.map((item, index) => [item.id, index])),
    turnTimes: { ...older.turnTimes, ...slice.turnTimes }, turnEnds: { ...older.turnEnds, ...slice.turnEnds },
    runPeers: { ...older.runPeers, ...slice.runPeers }, pluginTurns: { ...older.pluginTurns, ...slice.pluginTurns },
    decidedAt: { ...older.decidedAt, ...slice.decidedAt } };
}
