// 渲染层内的模拟 daemon：按协议收发 NDJSON 行，实现握手、请求、带 cursor 的事件流、
// Credit 背压和快照。界面开发（TENON_MOCK=1）和协议客户端测试都用它。
import {
  applyItemDelta,
  canRespondToItem,
  PROTOCOL_VERSIONS,
  unattendedDecision,
  type AnswerQuestion,
  type ApprovalItem,
  type Command,
  type CommandResult,
  type DecideApproval,
  type Device,
  type EndStatus,
  type Entity,
  type ForkSession,
  type Injection,
  type Message,
  type PeerFeatures,
  type Project,
  type ProtocolError,
  type QuestionItem,
  type Run,
  type Runtime,
  type Session,
  type SessionConfig,
  type SessionEvent,
  type SessionInjections,
  type SessionItem,
  type Snapshot,
  type Turn,
  type TurnError,
  type UnknownEvent,
  type UsageUpdated,
} from "@tenonade/protocol";
import type { OpenTransport, TransportHandlers } from "../transport";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventInput = DistributiveOmit<Exclude<SessionEvent, UnknownEvent>, "sessionId" | "seq">;
export type Reply = DecideApproval | AnswerQuestion;
type Handler<T extends Command["type"]> = (command: Extract<Command, { type: T }>) => CommandResult | Promise<CommandResult>;
export type CommandHandlers = { [T in Command["type"]]?: Handler<T> };

/** 带协议错误体的失败，例如 UnsupportedCapability 或带错误码的 CommandError。 */
export class MockError extends Error {
  constructor(readonly error: ProtocolError) {
    super(error.message ?? error.type);
  }
}

export const commandError = (code: string, message: string) => new MockError({ type: "CommandError", code, message });

/** 委派工具的估算注入量，合计约 520 tokens。 */
const DELEGATION_TOOLS: Injection[] = [
  ["delegate", 145], ["list_runtimes", 38], ["get_delegation", 52], ["list_delegations", 60],
  ["cancel_delegation", 41], ["steer_delegation", 74], ["read_receipt", 110],
].map(([name, estimatedTokens]) => ({ kind: "mcpTool", source: "tenon", name: name as string, estimatedTokens: estimatedTokens as number }));

interface MockSession {
  session: Session;
  /** 当前或最近一次 Run。新会话先建好 Run，延迟到 startRun 才写 RunStarted。 */
  run?: Run;
  runStarted: boolean;
  log: SessionEvent[];
  /** 这个序号及之前的事件不能再补推，订阅更早的 cursor 会收到 SnapshotRequired。 */
  compactedThrough: number;
  activeTurn?: { id: string; abort: AbortController };
  /** 等待回答的审批和提问：条目 ID → 收到回答后继续播放。 */
  waiters: Map<string, (reply: Reply) => void>;
  /** 本会话的委派工具注入偏好。 */
  delegationTools: boolean;
}

interface Stream {
  id: string;
  sessionId: string;
  credit: number;
  queue: SessionEvent[];
}

interface Connection {
  handlers: TransportHandlers;
  streams: Map<string, Stream>;
  open: boolean;
  greeted: boolean;
  /** 已用 ListRuntimes(subscribe) 订阅目录变更。 */
  runtimes: boolean;
}

export interface MockDaemonOptions {
  device?: Device;
  /** Welcome 里返回的跨机能力；省略时模拟不支持跨机的旧 daemon。 */
  features?: PeerFeatures;
  projects?: Project[];
  runtimes?: Runtime[];
  /** 收到 SendTurn 后要播放的内容；不提供时只记录 TurnStarted 和用户消息。 */
  onTurn?(sessionId: string, turn: Turn, signal: AbortSignal): void;
  /** 新会话的 RunStarted 延迟多久出现，用来展示“启动中”。 */
  runStartDelayMs?: number;
  /** 场景自定义的命令处理，例如 Runtime 刷新、额度和 CLI 更新。 */
  commands?: CommandHandlers;
}

/** 按日志折叠出每个条目的最新值，保持首次出现的顺序。 */
export function itemsOf(log: readonly SessionEvent[]): SessionItem[] {
  const items = new Map<string, SessionItem>();
  for (const event of log) {
    if (event.type === "ItemAdded" || event.type === "ItemUpdated") items.set(event.item.id, event.item);
    if (event.type === "ItemDelta") items.set(event.itemId, applyItemDelta(items.get(event.itemId)!, event));
  }
  return [...items.values()];
}

/** 按日志生成快照：条目、会话及历次 Run 和轮次的最新状态、最近一次用量。委派和交接随条目恢复。 */
export function snapshotOf(sessionId: string, log: readonly SessionEvent[]): Snapshot {
  const entities = new Map<string, Entity>();
  let usage: UsageUpdated | undefined;
  const end = (key: string, status: EndStatus, reason?: string, error?: TurnError) => {
    const entity = entities.get(key) as Run | Turn;
    entities.set(key, { ...entity, status, ...(reason ? { reason } : {}), ...(error ? { error } : {}) });
  };
  for (const event of log) {
    if (event.type === "SessionCreated") entities.set("session", event.session);
    if (event.type === "UnattendedChanged") {
      entities.set("session", { ...(entities.get("session") as Session), unattended: event.enabled });
    }
    if (event.type === "RunStarted") {
      entities.set(`run:${event.run.id}`, event.run);
      // 交接后 Session.runtimeId 跟随新 Run。
      const session = entities.get("session") as Session;
      entities.set("session", { ...session, runtimeId: event.run.runtimeId });
    }
    if (event.type === "RunEnded") end(`run:${event.runId}`, event.status, event.reason);
    if (event.type === "TurnStarted") entities.set(`turn:${event.turn.id}`, event.turn);
    if (event.type === "TurnEnded") end(`turn:${event.turnId}`, event.status, event.reason, event.error);
    if (event.type === "UsageUpdated") usage = event;
  }
  return {
    type: "Snapshot",
    sessionId,
    cursor: log.length,
    entities: [...entities.values()],
    items: itemsOf(log),
    ...(usage ? { usage } : {}),
  };
}

export class MockDaemon {
  /** 所有连接收到的客户端消息，测试用来检查 Subscribe 的 cursor 和 Credit。 */
  readonly received: Message[] = [];
  readonly sessions = new Map<string, MockSession>();
  readonly projects: Project[];
  readonly runtimes: Runtime[];
  globalDelegationTools = true;
  /** 订阅时多补推这么多条已处理过的事件，用来测试客户端去重。 */
  replayOverlap = 0;
  private readonly connections = new Set<Connection>();
  private nextId = 0;

  constructor(private readonly options: MockDaemonOptions = {}) {
    this.projects = [...(options.projects ?? [])];
    this.runtimes = [...(options.runtimes ?? [])];
  }

  open: OpenTransport = async (handlers) => {
    const connection: Connection = { handlers, streams: new Map(), open: true, greeted: false, runtimes: false };
    this.connections.add(connection);
    return {
      send: (line) => {
        if (!connection.open) return;
        this.receive(connection, JSON.parse(line) as Message);
      },
      close: () => {
        connection.open = false;
        this.connections.delete(connection);
      },
    };
  };

  /** 模拟 daemon 断线：所有连接收到 onClose。 */
  /** 向所有已握手的连接推送一条连接级消息，例如 PeerUpdated。 */
  broadcast(message: Message): void {
    for (const connection of this.connections) if (connection.greeted) this.deliver(connection, message);
  }

  dropConnections(reason = "模拟断线"): void {
    for (const connection of this.connections) {
      connection.open = false;
      queueMicrotask(() => connection.handlers.onClose(reason));
    }
    this.connections.clear();
  }

  createSession(
    projectId: string,
    runtimeId: string,
    extra: Partial<Omit<Session, "type" | "id" | "projectId" | "runtimeId">> = {},
    delegationTools = true,
  ): Session {
    const id = this.id("s");
    const session: Session = { type: "Session", id, projectId, runtimeId, kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra };
    this.sessions.set(id, {
      session, run: this.newRun(session), runStarted: false, log: [], compactedThrough: 0, waiters: new Map(), delegationTools,
    });
    this.append(id, { type: "SessionCreated", session });
    return session;
  }

  /** 替换一个 Runtime，推给已订阅目录的连接。 */
  setRuntime(runtime: Runtime): Runtime {
    const at = this.runtimes.findIndex((item) => item.id === runtime.id);
    if (at < 0) this.runtimes.push(runtime);
    else this.runtimes[at] = runtime;
    for (const connection of this.connections) {
      if (connection.runtimes) this.deliver(connection, { type: "RuntimeUpdated", runtime });
    }
    return runtime;
  }

  runtime(id: string): Runtime {
    const runtime = this.runtimes.find((item) => item.id === id);
    if (!runtime) throw commandError("NotFound", `没有 Runtime ${id}`);
    return runtime;
  }

  /** 原样装入一段事件日志（例如 protocol 的 fixtures/events），patch 覆盖会话的标题、项目等字段。 */
  load(events: readonly SessionEvent[], patch: Partial<Session> = {}): string {
    const first = events[0];
    if (first?.type !== "SessionCreated") throw new Error("mock: 日志要以 SessionCreated 开头");
    const session = { ...first.session, ...patch };
    this.sessions.set(session.id, { session, runStarted: false, log: [], compactedThrough: 0, waiters: new Map(), delegationTools: true });
    this.append(session.id, { type: "SessionCreated", session });
    this.replay(events.slice(1));
    return session.id;
  }

  /** 按原序号追加事件，用于在 load 之后接着播放同一份日志的后半段。 */
  replay(events: readonly SessionEvent[]): void {
    for (const event of events) this.append(event.sessionId, event as EventInput);
  }

  startRun(sessionId: string): void {
    const s = this.must(sessionId);
    if (s.runStarted && s.run?.status === "running") return;
    if (!s.run || s.run.status !== "running") s.run = this.newRun(s.session);
    this.append(sessionId, { type: "RunStarted", run: s.run });
  }

  /** 开始一轮并写入用户消息；autoplay 为 true 时交给 onTurn 播放回复。 */
  startTurn(sessionId: string, text: string, config?: SessionConfig, autoplay = true): { turn: Turn; signal: AbortSignal } {
    const s = this.must(sessionId);
    s.activeTurn?.abort.abort();
    if (!s.run || s.run.status !== "running") this.startRun(sessionId);
    const turn: Turn = {
      type: "Turn",
      id: this.id("turn"),
      runId: s.run!.id,
      text,
      config: config ?? s.session.config,
      status: "running",
    };
    this.append(sessionId, { type: "TurnStarted", turn });
    this.append(sessionId, { type: "ItemAdded", item: { type: "userMessage", id: this.id("u"), turnId: turn.id, status: "completed", text } });
    const signal = s.activeTurn!.abort.signal;
    if (autoplay) this.options.onTurn?.(sessionId, turn, signal);
    return { turn, signal };
  }

  /** 结束一轮：先收尾这一轮还没结束的条目，待答请求标为失效。 */
  endTurn(sessionId: string, turnId: string, status: EndStatus, reason?: string, error?: TurnError): void {
    const s = this.must(sessionId);
    for (const item of itemsOf(s.log)) {
      // 委派卡片的状态跟随受托会话，不随发起轮结束。
      if (item.turnId !== turnId || item.type === "delegation") continue;
      if ((item.type === "approval" || item.type === "question") && item.status === "pending") {
        s.waiters.delete(item.id);
        this.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "expired" } });
      } else if (item.status === "pending" || item.status === "running") {
        this.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "cancelled" } as SessionItem });
      }
    }
    this.append(sessionId, { type: "TurnEnded", turnId, status, ...(reason ? { reason } : {}), ...(error ? { error } : {}) });
  }

  /** 写入一个待答的审批或提问，等待客户端回答。无人值守时有临时许可的审批直接写成已通过。 */
  request(sessionId: string, item: ApprovalItem | QuestionItem): Promise<Reply> {
    const s = this.must(sessionId);
    const decision = item.type === "approval" && s.session.unattended ? unattendedDecision(item.options) : undefined;
    if (item.type === "approval" && decision) {
      this.append(sessionId, { type: "ItemAdded", item: { ...item, status: "answered", decision, decidedBy: "unattended" } });
      return Promise.resolve({ type: "DecideApproval", sessionId, approvalId: item.id, decision });
    }
    return new Promise((resolve) => {
      s.waiters.set(item.id, resolve);
      this.append(sessionId, { type: "ItemAdded", item });
    });
  }

  /** 开启无人值守后，结算本会话仍在等待、带临时许可的审批。 */
  private settleUnattended(sessionId: string): void {
    const s = this.must(sessionId);
    for (const item of itemsOf(s.log)) {
      if (item.type !== "approval" || item.status !== "pending") continue;
      const decision = unattendedDecision(item.options);
      if (!decision) continue;
      this.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "answered", decision, decidedBy: "unattended" } });
      const then = s.waiters.get(item.id);
      s.waiters.delete(item.id);
      then?.({ type: "DecideApproval", sessionId, approvalId: item.id, decision });
    }
  }

  private injections(sessionId: string): SessionInjections {
    const s = this.must(sessionId);
    const enabled = !s.session.readOnly && s.session.canDelegate && this.globalDelegationTools && s.delegationTools;
    const items = enabled ? DELEGATION_TOOLS : [];
    return {
      type: "SessionInjections",
      sessionId,
      delegationToolsEnabled: enabled,
      sessionDelegationTools: s.delegationTools,
      globalDelegationTools: this.globalDelegationTools,
      estimated: true,
      items,
      totalEstimatedTokens: items.reduce((sum, item) => sum + item.estimatedTokens, 0),
    };
  }

  /** 从可写、空闲会话的轮次或条目处分叉：新会话只带来源链接，按回放记录方法。 */
  fork(command: ForkSession): Session {
    const s = this.must(command.sessionId);
    if (s.session.readOnly) throw commandError("ReadOnlySession", "只读会话不能分叉");
    if (s.activeTurn) throw commandError("SessionBusy", "会话正在运行，等这一轮结束再分叉");
    const { at } = command;
    const terminal = (item: SessionItem) => !["pending", "running"].includes(item.status);
    const throughSeq = at.kind === "turn"
      ? s.log.find((event) => event.type === "TurnEnded" && event.turnId === at.id)?.seq
      : s.log.find((event) => (event.type === "ItemAdded" || event.type === "ItemUpdated")
        && event.item.id === at.id && terminal(event.item))?.seq;
    if (throughSeq === undefined) throw commandError("InvalidForkPoint", "分叉点不存在或还没结束");
    const budget = command.replayBudgetTokens ?? 16_000;
    const chars = itemsOf(s.log.slice(0, throughSeq))
      .reduce((sum, item) => sum + (item.type === "userMessage" || item.type === "agentMessage" ? item.text.length : 0), 0);
    const { projectId, runtimeId, config, canDelegate, title } = s.session;
    const session = this.createSession(projectId, runtimeId, {
      config,
      canDelegate,
      title: command.title ?? `${title ?? "未命名会话"}（分叉）`,
      forkedFrom: {
        sessionId: s.session.id, at, throughSeq, method: "replay",
        replayedTokens: Math.min(Math.ceil(chars / 4), budget), replayBudgetTokens: budget,
      },
    }, s.delegationTools);
    setTimeout(() => this.startRun(session.id), this.options.runStartDelayMs ?? 0);
    return session;
  }

  /** 已写入日志的条目在被回答后继续播放。 */
  onReply(sessionId: string, itemId: string, then: (reply: Reply) => void): void {
    this.must(sessionId).waiters.set(itemId, then);
  }

  append(sessionId: string, input: EventInput): SessionEvent {
    const s = this.must(sessionId);
    const event = { ...input, sessionId, seq: s.log.length + 1 } as SessionEvent;
    s.log.push(event);
    if (event.type === "UnattendedChanged") s.session = { ...s.session, unattended: event.enabled };
    if (event.type === "RunStarted") {
      s.run = event.run;
      s.runStarted = true;
    }
    if (event.type === "RunEnded" && s.run?.id === event.runId) s.run = { ...s.run, status: event.status };
    if (event.type === "TurnStarted") s.activeTurn = { id: event.turn.id, abort: new AbortController() };
    if (event.type === "TurnEnded" && s.activeTurn?.id === event.turnId) s.activeTurn = undefined;
    for (const connection of this.connections) {
      for (const stream of connection.streams.values()) {
        if (stream.sessionId !== sessionId) continue;
        stream.queue.push(event);
        this.pump(connection, stream);
      }
    }
    return event;
  }

  /** 丢弃到 throughSeq 为止的补推能力，模拟 daemon 压缩了旧事件。 */
  compact(sessionId: string, throughSeq: number): void {
    this.must(sessionId).compactedThrough = throughSeq;
  }

  id(prefix: string): string {
    return `${prefix}-${++this.nextId}`;
  }

  private newRun(session: Session): Run {
    return {
      type: "Run",
      id: this.id("run"),
      sessionId: session.id,
      runtimeId: session.runtimeId,
      nativeSessionId: this.id("native"),
      status: "running",
    };
  }

  private must(sessionId: string): MockSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`mock: 没有会话 ${sessionId}`);
    return s;
  }

  private deliver(connection: Connection, message: Message): void {
    queueMicrotask(() => {
      if (connection.open) connection.handlers.onLine(JSON.stringify(message));
    });
  }

  private pump(connection: Connection, stream: Stream): void {
    while (stream.credit > 0 && stream.queue.length > 0) {
      const event = stream.queue.shift()!;
      stream.credit--;
      this.deliver(connection, { type: "StreamData", streamId: stream.id, event });
    }
  }

  private receive(connection: Connection, message: Message): void {
    this.received.push(message);
    if (!connection.greeted) {
      if (message.type !== "Hello") return;
      connection.greeted = true;
      this.deliver(connection, {
        type: "Welcome",
        versions: PROTOCOL_VERSIONS,
        version: PROTOCOL_VERSIONS.max,
        ...(this.options.device ? { device: this.options.device } : {}),
        ...(this.options.features ? { features: this.options.features } : {}),
      });
      return;
    }
    if (message.type === "Credit") {
      const stream = connection.streams.get(message.streamId);
      if (!stream) return;
      stream.credit += message.credit;
      this.pump(connection, stream);
      return;
    }
    if (message.type !== "Request") return;
    const { requestId } = message;
    const fail = (error: unknown) => this.deliver(connection, {
      type: "Error",
      requestId,
      error: error instanceof MockError ? error.error
        : { type: "CommandError", code: "mock", message: error instanceof Error ? error.message : String(error) },
    });
    try {
      const result = this.handle(connection, message.command);
      if (result instanceof Promise) {
        result.then((value) => this.deliver(connection, { type: "Response", requestId, result: value }), fail);
      } else this.deliver(connection, { type: "Response", requestId, result });
    } catch (error) {
      fail(error);
    }
  }

  /** 核对回答后原子写入 answered，密文问题不记录答案。 */
  private answer(command: Reply): CommandResult {
    const s = this.must(command.sessionId);
    const id = command.type === "DecideApproval" ? command.approvalId : command.questionId;
    const item = itemsOf(s.log).find((entry) => entry.id === id);
    if (!item || (item.type !== "approval" && item.type !== "question") || !canRespondToItem(item, command)) {
      throw new Error("请求不存在、已处理或回答无效");
    }
    if (item.type === "approval" && command.type === "DecideApproval") {
      this.append(command.sessionId, {
        type: "ItemUpdated", item: { ...item, status: "answered", decision: command.decision, decidedBy: "user" },
      });
    }
    if (item.type === "question" && command.type === "AnswerQuestion") {
      this.append(command.sessionId, {
        type: "ItemUpdated",
        item: { ...item, status: "answered", ...(item.secret ? {} : { answer: command.answer }) },
      });
    }
    const then = s.waiters.get(id);
    s.waiters.delete(id);
    then?.(command);
    return { type: "Ok" };
  }

  private handle(connection: Connection, command: Command): CommandResult | Promise<CommandResult> {
    const custom = this.options.commands?.[command.type] as Handler<typeof command.type> | undefined;
    if (custom) return custom(command as never);
    switch (command.type) {
      case "ListProjects":
        return { type: "ListProjectsResult", projects: [...this.projects] };
      case "ListRuntimes":
        if (command.subscribe !== undefined) connection.runtimes = command.subscribe;
        return { type: "ListRuntimesResult", runtimes: [...this.runtimes] };
      case "ListSessions":
        return {
          type: "ListSessionsResult",
          sessions: [...this.sessions.values()]
            .map((s) => s.session)
            .filter((s) => !command.projectId || s.projectId === command.projectId)
            .reverse(),
        };
      case "CreateSession": {
        let projectId = command.projectId;
        if (!projectId) {
          // 省略项目时分配一个私有的临时工作区。
          projectId = this.id("scratch");
          this.projects.push({
            type: "Project", kind: "scratch", id: projectId, deviceId: this.options.device?.id ?? "dev-local",
            name: "临时工作区", path: `~/.tenon/scratch/${projectId}`,
          });
        }
        const session = this.createSession(projectId, command.runtimeId, {
          canDelegate: command.canDelegate ?? true,
          ...(command.unattended ? { unattended: true } : {}),
          ...(command.title ? { title: command.title } : {}),
          config: command.config ?? {},
        }, command.delegationTools ?? true);
        setTimeout(() => this.startRun(session.id), this.options.runStartDelayMs ?? 0);
        return session;
      }
      case "ForkSession":
        return this.fork(command);
      case "SetUnattended": {
        const s = this.must(command.sessionId);
        if (s.session.readOnly) throw commandError("ReadOnlySession", "只读会话跟随所属会话");
        if ((s.session.unattended ?? false) !== command.enabled) {
          this.append(command.sessionId, { type: "UnattendedChanged", enabled: command.enabled });
          if (command.enabled) this.settleUnattended(command.sessionId);
        }
        return s.session;
      }
      case "GetSessionInjections":
        return this.injections(command.sessionId);
      case "SetDelegationTools": {
        const s = this.must(command.sessionId);
        if (command.enabled && (!s.session.canDelegate || s.session.readOnly)) {
          throw commandError("DelegationNotAllowed", "这个会话没有委派授权");
        }
        if (s.activeTurn) throw commandError("SessionBusy", "会话正在运行，等这一轮结束再改");
        s.delegationTools = command.enabled;
        return this.injections(command.sessionId);
      }
      case "GetGlobalDelegationTools":
        return { type: "GlobalDelegationTools", enabled: this.globalDelegationTools };
      case "SetGlobalDelegationTools":
        this.globalDelegationTools = command.enabled;
        return { type: "GlobalDelegationTools", enabled: command.enabled };
      case "SendTurn": {
        if (this.must(command.sessionId).session.readOnly) throw new Error("只读会话不能发送消息");
        return this.startTurn(command.sessionId, command.text, command.config).turn;
      }
      case "CancelTurn": {
        const s = this.must(command.sessionId);
        if (s.activeTurn?.id !== command.turnId) throw new Error("这一轮已经结束");
        s.activeTurn.abort.abort();
        this.endTurn(command.sessionId, command.turnId, "cancelled", "用户停止");
        return { type: "Ok" };
      }
      case "DecideApproval":
      case "AnswerQuestion":
        return this.answer(command);
      case "SteerTurn":
        return { type: "Ok" };
      case "Subscribe": {
        const s = this.must(command.sessionId);
        const stream: Stream = { id: this.id("st"), sessionId: command.sessionId, credit: 0, queue: [] };
        if (command.cursor < s.compactedThrough) {
          stream.queue.push({ type: "SnapshotRequired", sessionId: command.sessionId, seq: s.log.length });
        } else {
          stream.queue.push(...s.log.slice(Math.max(0, command.cursor - this.replayOverlap)));
        }
        connection.streams.set(stream.id, stream);
        return { type: "Subscribed", streamId: stream.id, highWater: s.log.length };
      }
      case "Unsubscribe": {
        connection.streams.delete(command.streamId);
        return { type: "Ok" };
      }
      case "GetSnapshot":
        return snapshotOf(command.sessionId, this.must(command.sessionId).log);
      default:
        throw new Error(`模拟 daemon 不支持 ${command.type}`);
    }
  }
}
