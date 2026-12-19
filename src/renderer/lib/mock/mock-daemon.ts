// 渲染层内的模拟 daemon：按协议收发 NDJSON 行，实现握手、请求、带 cursor 的事件流、
// Credit 背压和快照。界面开发（TENON_MOCK=1）和协议客户端测试都用它。
import type {
  ApprovalDecision,
  Command,
  CommandResult,
  Device,
  Message,
  Project,
  Run,
  Runtime,
  Session,
  SessionEvent,
  Turn,
  UnknownEvent,
} from "@tenonade/protocol";
import type { OpenTransport, TransportHandlers } from "../transport";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventInput = DistributiveOmit<Exclude<SessionEvent, UnknownEvent>, "sessionId" | "seq">;

interface MockSession {
  session: Session;
  run: Run;
  log: SessionEvent[];
  /** 这个序号及之前的事件不能再补推，订阅更早的 cursor 会收到 SnapshotRequired。 */
  compactedThrough: number;
  activeTurn?: { id: string; abort: AbortController };
  approvals: Map<string, (decision: ApprovalDecision) => void>;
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
}

export interface MockDaemonOptions {
  device?: Device;
  projects?: Project[];
  runtimes?: Runtime[];
  /** 收到 SendTurn 后要播放的内容；不提供时只记录 TurnStarted。 */
  onTurn?(sessionId: string, turn: Turn, signal: AbortSignal): void;
  /** 新会话的 RunStarted 延迟多久出现，用来展示“启动中”。 */
  runStartDelayMs?: number;
}

export class MockDaemon {
  /** 所有连接收到的客户端消息，测试用来检查 Subscribe 的 cursor 和 Credit。 */
  readonly received: Message[] = [];
  readonly sessions = new Map<string, MockSession>();
  /** 订阅时多补推这么多条已处理过的事件，用来测试客户端去重。 */
  replayOverlap = 0;
  private readonly connections = new Set<Connection>();
  private nextId = 0;

  constructor(private readonly options: MockDaemonOptions = {}) {}

  open: OpenTransport = async (handlers) => {
    const connection: Connection = { handlers, streams: new Map(), open: true, greeted: false };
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
  dropConnections(reason = "模拟断线"): void {
    for (const connection of this.connections) {
      connection.open = false;
      queueMicrotask(() => connection.handlers.onClose(reason));
    }
    this.connections.clear();
  }

  createSession(projectId: string, runtimeId: string, title?: string): Session {
    const id = this.id("s");
    const session: Session = { type: "Session", id, projectId, runtimeId, ...(title ? { title } : {}) };
    const run: Run = { type: "Run", id: this.id("run"), sessionId: id, runtimeId, nativeSessionId: this.id("native") };
    this.sessions.set(id, { session, run, log: [], compactedThrough: 0, approvals: new Map() });
    this.append(id, { type: "SessionCreated", session });
    return session;
  }

  startRun(sessionId: string): void {
    const s = this.must(sessionId);
    this.append(sessionId, { type: "RunStarted", run: s.run });
  }

  /** 开始一轮；autoplay 为 true 时交给 onTurn 播放回复。 */
  startTurn(sessionId: string, text: string, autoplay = true): { turn: Turn; signal: AbortSignal } {
    const s = this.must(sessionId);
    s.activeTurn?.abort.abort();
    const turn: Turn = { type: "Turn", id: this.id("turn"), runId: s.run.id, text };
    const abort = new AbortController();
    s.activeTurn = { id: turn.id, abort };
    this.append(sessionId, { type: "TurnStarted", turn });
    if (autoplay) this.options.onTurn?.(sessionId, turn, abort.signal);
    return { turn, signal: abort.signal };
  }

  endTurn(sessionId: string, turnId: string, status: "completed" | "cancelled" | "failed", reason?: string): void {
    const s = this.must(sessionId);
    if (s.activeTurn?.id === turnId) s.activeTurn = undefined;
    this.append(sessionId, { type: "TurnEnded", turnId, status, ...(reason ? { reason } : {}) });
  }

  /** 发出审批请求并等待客户端的 DecideApproval。 */
  requestApproval(sessionId: string, turnId: string, prompt: string, toolCallId?: string): Promise<ApprovalDecision> {
    const s = this.must(sessionId);
    const approvalId = this.id("ap");
    return new Promise((resolve) => {
      s.approvals.set(approvalId, resolve);
      this.append(sessionId, {
        type: "ApprovalRequested",
        turnId,
        approvalId,
        prompt,
        ...(toolCallId ? { toolCallId } : {}),
      });
    });
  }

  append(sessionId: string, input: EventInput): SessionEvent {
    const s = this.must(sessionId);
    const event = { ...input, sessionId, seq: s.log.length + 1 } as SessionEvent;
    s.log.push(event);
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
        versions: { min: 1, max: 1 },
        version: 1,
        ...(this.options.device ? { device: this.options.device } : {}),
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
    try {
      const result = this.handle(connection, message.command);
      this.deliver(connection, { type: "Response", requestId: message.requestId, result });
    } catch (error) {
      this.deliver(connection, {
        type: "Error",
        requestId: message.requestId,
        error: { type: "CommandError", code: "mock", message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private handle(connection: Connection, command: Command): CommandResult {
    switch (command.type) {
      case "ListProjects":
        return { type: "ListProjectsResult", projects: this.options.projects ?? [] };
      case "ListRuntimes":
        return { type: "ListRuntimesResult", runtimes: this.options.runtimes ?? [] };
      case "ListSessions":
        return {
          type: "ListSessionsResult",
          sessions: [...this.sessions.values()]
            .map((s) => s.session)
            .filter((s) => !command.projectId || s.projectId === command.projectId)
            .reverse(),
        };
      case "CreateSession": {
        const session = this.createSession(command.projectId, command.runtimeId, command.title);
        setTimeout(() => this.startRun(session.id), this.options.runStartDelayMs ?? 0);
        return session;
      }
      case "SendTurn":
        return this.startTurn(command.sessionId, command.text).turn;
      case "CancelTurn": {
        const s = this.must(command.sessionId);
        if (s.activeTurn?.id !== command.turnId) throw new Error("这一轮已经结束");
        s.activeTurn.abort.abort();
        this.endTurn(command.sessionId, command.turnId, "cancelled", "用户停止");
        return { type: "Ok" };
      }
      case "DecideApproval": {
        const s = this.must(command.sessionId);
        const resolve = s.approvals.get(command.approvalId);
        if (!resolve) throw new Error("审批不存在或已处理");
        s.approvals.delete(command.approvalId);
        this.append(command.sessionId, {
          type: "ApprovalDecided",
          approvalId: command.approvalId,
          decision: command.decision,
        });
        resolve(command.decision);
        return { type: "Ok" };
      }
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
        return { type: "Subscribed", streamId: stream.id };
      }
      case "Unsubscribe": {
        connection.streams.delete(command.streamId);
        return { type: "Ok" };
      }
      case "GetSnapshot": {
        const s = this.must(command.sessionId);
        return {
          type: "Snapshot",
          sessionId: command.sessionId,
          cursor: s.log.length,
          entities: [s.session, s.run],
          events: [...s.log],
        };
      }
      default:
        throw new Error(`模拟 daemon 不支持 ${command.type}`);
    }
  }
}
