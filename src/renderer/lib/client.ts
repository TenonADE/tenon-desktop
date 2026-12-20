// 协议客户端：握手、按 requestId 关联请求、带 cursor 订阅会话事件、用 Credit 控制背压、
// 断线后按 cursor 重连补推、收到 SnapshotRequired 时拉快照。消息类型和解码都来自 @tenonade/protocol。
import {
  decodeMessage,
  negotiateVersion,
  PROTOCOL_VERSIONS,
  type Command,
  type CommandResult,
  type Delegation,
  type DelegationTree,
  type GlobalDelegationTools,
  type HistoryPage,
  type LanStatus,
  type ListTrustedClientsResult,
  type ListProjectsResult,
  type ListRuntimesResult,
  type ListSessionsResult,
  type Message,
  type Ok,
  type PairingOfferResult,
  type ProtocolError,
  type Runtime,
  type RuntimeUpdated,
  type RuntimeUpdateInfo,
  type Session,
  type SessionInjections,
  type SessionEvent,
  type Snapshot,
  type Subscribed,
  type Turn,
} from "@tenonade/protocol";
import type { OpenTransport, Transport } from "./transport";

type ResultMap = {
  GetLanStatus: LanStatus;
  CreatePairingOffer: PairingOfferResult;
  ListTrustedClients: ListTrustedClientsResult;
  RevokeTrustedClient: Ok;
  ListProjects: ListProjectsResult;
  ListRuntimes: ListRuntimesResult;
  RefreshRuntime: Runtime;
  RefreshQuota: Runtime;
  CheckRuntimeUpdate: RuntimeUpdateInfo;
  UpdateRuntime: Runtime;
  ListSessions: ListSessionsResult;
  CreateSession: Session;
  ForkSession: Session;
  SetUnattended: Session;
  SendTurn: Turn;
  SteerTurn: Ok;
  CancelTurn: Ok;
  CancelSession: Ok;
  DecideApproval: Ok;
  AnswerQuestion: Ok;
  Handoff: Ok;
  ReadHistory: HistoryPage;
  Unsubscribe: Ok;
  Subscribe: Subscribed;
  GetSnapshot: Snapshot;
  Delegate: Delegation;
  CancelDelegation: Ok;
  GetDelegationTree: DelegationTree;
  SetDelegationTools: SessionInjections;
  GetGlobalDelegationTools: GlobalDelegationTools;
  SetGlobalDelegationTools: GlobalDelegationTools;
  GetSessionInjections: SessionInjections;
};

// 见 protocol 的 docs/compatibility.md「请求与流」。
const RESULT_TYPE: { [K in Command["type"]]: ResultMap[K]["type"] } = {
  GetLanStatus: "LanStatus",
  CreatePairingOffer: "PairingOfferResult",
  ListTrustedClients: "ListTrustedClientsResult",
  RevokeTrustedClient: "Ok",
  ListProjects: "ListProjectsResult",
  ListRuntimes: "ListRuntimesResult",
  RefreshRuntime: "Runtime",
  RefreshQuota: "Runtime",
  CheckRuntimeUpdate: "RuntimeUpdateInfo",
  UpdateRuntime: "Runtime",
  ListSessions: "ListSessionsResult",
  CreateSession: "Session",
  ForkSession: "Session",
  SetUnattended: "Session",
  SendTurn: "Turn",
  SteerTurn: "Ok",
  CancelTurn: "Ok",
  CancelSession: "Ok",
  DecideApproval: "Ok",
  AnswerQuestion: "Ok",
  Handoff: "Ok",
  ReadHistory: "HistoryPage",
  Unsubscribe: "Ok",
  Subscribe: "Subscribed",
  GetSnapshot: "Snapshot",
  Delegate: "Delegation",
  CancelDelegation: "Ok",
  GetDelegationTree: "DelegationTree",
  SetDelegationTools: "SessionInjections",
  GetGlobalDelegationTools: "GlobalDelegationTools",
  SetGlobalDelegationTools: "GlobalDelegationTools",
  GetSessionInjections: "SessionInjections",
};

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "rejected" | "closed";

export class RequestError extends Error {
  constructor(readonly error: ProtocolError) {
    super(error.message ?? (error.type === "CommandError" ? error.code : error.type));
  }
}

export interface StreamHandlers {
  onEvent(event: SessionEvent): void;
  /** 收到快照：调用方用它重建该会话的状态，之后的事件从 snapshot.cursor 之后继续。 */
  onSnapshot(snapshot: Snapshot): void;
}

export interface ClientOptions {
  open: OpenTransport;
  onStatus?(status: ConnectionStatus, detail?: string): void;
  /** 按收帧顺序交付目录和更新（含刷新命令返回的完整 Runtime），避免慢请求结束后旧目录覆盖新状态。 */
  onRuntimes?(update: ListRuntimesResult | RuntimeUpdated): void;
  /** 每条流的额度窗口；消费掉一半后补发额度。 */
  creditWindow?: number;
  /** 第 n 次重连前的等待时间，超出后取最后一项。 */
  reconnectDelaysMs?: number[];
}

interface Subscription {
  sessionId: string;
  handlers: StreamHandlers;
  cursor: number;
  streamId?: string;
  /** 自上次补发额度以来消费的条数。 */
  consumed: number;
  resyncing: boolean;
  active: boolean;
}

interface Pending {
  expected: CommandResult["type"];
  resolve(result: CommandResult): void;
  reject(error: Error): void;
}

export class ProtocolClient {
  readonly creditWindow: number;
  private readonly reconnectDelays: number[];
  private transport?: Transport;
  private ready = false;
  private everOpened = false;
  private stopped = false;
  private attempt = 0;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private readonly pending = new Map<string, Pending>();
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly streams = new Map<string, Subscription>();

  constructor(private readonly options: ClientOptions) {
    this.creditWindow = options.creditWindow ?? 64;
    this.reconnectDelays = options.reconnectDelaysMs ?? [250, 500, 1000, 2000, 5000];
  }

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    const transport = this.transport;
    this.dropConnection("客户端已关闭");
    transport?.close();
    this.setStatus("closed");
  }

  request<C extends Command>(command: C): Promise<ResultMap[C["type"]]> {
    if (!this.transport || !this.ready) return Promise.reject(new Error("daemon 未连接"));
    // daemon 按请求 ID 持久化写回执，跨窗口、跨重启也不能复用。
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, {
        expected: RESULT_TYPE[command.type],
        resolve: resolve as (result: CommandResult) => void,
        reject,
      });
      this.send({ type: "Request", requestId, command });
    });
  }

  /** 订阅一个会话的事件流。重连后会自动按已处理到的 cursor 继续。返回取消订阅的函数。 */
  subscribe(sessionId: string, handlers: StreamHandlers, cursor = 0): () => void {
    this.unsubscribe(sessionId);
    const sub: Subscription = { sessionId, handlers, cursor, consumed: 0, resyncing: false, active: true };
    this.subscriptions.set(sessionId, sub);
    if (this.ready) void this.openStream(sub);
    return () => {
      if (this.subscriptions.get(sessionId) === sub) this.unsubscribe(sessionId);
    };
  }

  cursorOf(sessionId: string): number | undefined {
    return this.subscriptions.get(sessionId)?.cursor;
  }

  private unsubscribe(sessionId: string): void {
    const sub = this.subscriptions.get(sessionId);
    if (!sub) return;
    sub.active = false;
    this.subscriptions.delete(sessionId);
    this.closeStream(sub);
  }

  private closeStream(sub: Subscription): void {
    const streamId = sub.streamId;
    if (!streamId) return;
    sub.streamId = undefined;
    this.streams.delete(streamId);
    this.request({ type: "Unsubscribe", streamId }).catch(() => {});
  }

  private async openStream(sub: Subscription): Promise<void> {
    let subscribed: Subscribed;
    try {
      subscribed = await this.request({ type: "Subscribe", sessionId: sub.sessionId, cursor: sub.cursor });
    } catch (error) {
      if (error instanceof RequestError) console.warn(`订阅 ${sub.sessionId} 失败`, error.error);
      return; // 断线时由重连重新订阅。
    }
    if (!sub.active || this.subscriptions.get(sub.sessionId) !== sub) {
      this.request({ type: "Unsubscribe", streamId: subscribed.streamId }).catch(() => {});
      return;
    }
    sub.streamId = subscribed.streamId;
    sub.consumed = 0;
    this.streams.set(subscribed.streamId, sub);
    // 每条流的初始额度为 0，先给满一个窗口。
    this.send({ type: "Credit", streamId: subscribed.streamId, credit: this.creditWindow });
  }

  /** SnapshotRequired：停止沿旧游标补推，拉快照，再从快照的 cursor 重新订阅。 */
  private async resync(sub: Subscription): Promise<void> {
    if (sub.resyncing) return;
    sub.resyncing = true;
    this.closeStream(sub);
    try {
      const snapshot = await this.request({ type: "GetSnapshot", sessionId: sub.sessionId });
      if (!sub.active) return;
      sub.handlers.onSnapshot(snapshot);
      sub.cursor = snapshot.cursor;
    } catch {
      return; // 断线后重连会再次触发 SnapshotRequired。
    } finally {
      sub.resyncing = false;
    }
    await this.openStream(sub);
  }

  private onStreamData(streamId: string, event: SessionEvent): void {
    const sub = this.streams.get(streamId);
    if (!sub) return; // 已退订或已被快照替换的旧流。
    sub.consumed++;
    if (event.type === "SnapshotRequired") {
      void this.resync(sub);
      return;
    }
    if (event.sessionId === sub.sessionId && event.seq > sub.cursor) {
      sub.handlers.onEvent(event);
      sub.cursor = event.seq;
    }
    // 事件处理完才补发额度，消费跟不上时 daemon 自然暂停发送。
    if (sub.consumed >= this.creditWindow / 2 && sub.streamId === streamId) {
      this.send({ type: "Credit", streamId, credit: sub.consumed });
      sub.consumed = 0;
    }
  }

  private async connect(): Promise<void> {
    this.setStatus(this.everOpened ? "reconnecting" : "connecting");
    let transport: Transport;
    try {
      transport = await this.options.open({
        onLine: (line) => {
          if (this.transport === transport) this.onLine(line);
        },
        onClose: (reason) => {
          if (this.transport === transport) this.onClose(reason);
        },
      });
    } catch (error) {
      this.scheduleReconnect(error instanceof Error ? error.message : String(error));
      return;
    }
    if (this.stopped) return transport.close();
    this.transport = transport;
    this.send({ type: "Hello", versions: PROTOCOL_VERSIONS });
  }

  private onClose(reason: string): void {
    this.dropConnection(reason);
    this.scheduleReconnect(reason);
  }

  private dropConnection(reason: string): void {
    this.transport = undefined;
    this.ready = false;
    for (const request of this.pending.values()) request.reject(new Error(`连接已断开：${reason}`));
    this.pending.clear();
    this.streams.clear();
    for (const sub of this.subscriptions.values()) {
      sub.streamId = undefined;
      sub.consumed = 0;
    }
  }

  private scheduleReconnect(detail: string): void {
    if (this.stopped) return;
    const delay = this.reconnectDelays[Math.min(this.attempt, this.reconnectDelays.length - 1)] ?? 1000;
    this.attempt++;
    this.setStatus(this.everOpened ? "reconnecting" : "connecting", detail);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }

  private onLine(line: string): void {
    let message: Message | undefined;
    try {
      message = decodeMessage(JSON.parse(line));
    } catch {
      console.warn("忽略无法解码的消息");
      return;
    }
    if (!message) return; // 未知变体，按兼容规则跳过。
    if (!this.ready) return this.onHandshake(message);

    switch (message.type) {
      case "Response": {
        const request = this.pending.get(message.requestId);
        if (!request) return;
        this.pending.delete(message.requestId);
        if (message.result.type === request.expected) {
          if (message.result.type === "ListRuntimesResult") this.options.onRuntimes?.(message.result);
          if (message.result.type === "Runtime") this.options.onRuntimes?.({ type: "RuntimeUpdated", runtime: message.result });
          request.resolve(message.result);
        } else request.reject(new Error(`响应类型不符：期望 ${request.expected}，收到 ${message.result.type}`));
        return;
      }
      case "Error": {
        const request = this.pending.get(message.requestId);
        if (!request) return;
        this.pending.delete(message.requestId);
        request.reject(new RequestError(message.error));
        return;
      }
      case "RuntimeUpdated":
        return this.options.onRuntimes?.(message);
      case "StreamData":
        return this.onStreamData(message.streamId, message.event);
      case "StreamEnd": {
        const sub = this.streams.get(message.streamId);
        this.streams.delete(message.streamId);
        if (sub?.streamId === message.streamId) sub.streamId = undefined;
        return;
      }
      default:
        return;
    }
  }

  private onHandshake(message: Message): void {
    if (message.type === "Reject") {
      // 版本不兼容不会因重试而改变，停止重连。
      const transport = this.transport;
      this.stopped = true;
      this.dropConnection(message.reason);
      transport?.close();
      this.setStatus("rejected", `daemon 拒绝连接：${message.reason}`);
      return;
    }
    if (message.type !== "Welcome") return;
    let chosen: number | null;
    try {
      chosen = negotiateVersion(PROTOCOL_VERSIONS, message.versions);
    } catch {
      chosen = null;
    }
    if (chosen !== message.version) {
      const transport = this.transport;
      this.dropConnection("握手版本不一致");
      transport?.close();
      this.stopped = true;
      this.setStatus("rejected", `握手版本不一致：daemon 选择 ${message.version}，本端计算为 ${chosen}`);
      return;
    }
    this.ready = true;
    this.everOpened = true;
    this.attempt = 0;
    this.setStatus("open");
    for (const sub of this.subscriptions.values()) {
      if (!sub.resyncing) void this.openStream(sub);
    }
  }

  private send(message: Message): void {
    this.transport?.send(JSON.stringify(message));
  }

  private setStatus(status: ConnectionStatus, detail?: string): void {
    this.options.onStatus?.(status, detail);
  }
}
