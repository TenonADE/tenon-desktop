// 协议客户端：握手、按 requestId 关联请求、带 cursor 订阅会话事件、用 Credit 控制背压、
// 断线后按 cursor 重连补推、收到 SnapshotRequired 时拉快照。消息类型和解码都来自 @tenonade/protocol。
import {
  commandResultTypes,
  decodeMessage,
  negotiatePeerFeatures,
  negotiateVersion,
  PROTOCOL_VERSIONS,
  type Command,
  type CommandResult,
  type Device,
  type JsonValue,
  type ListRuntimesResult,
  type OpenPluginPanel,
  type Message,
  type PeerFeatures,
  type PeerTarget,
  type PluginContext,
  type PluginList,
  type PluginUpdated,
  type PluginViewChanged,
  type ProtocolError,
  type RuntimeUpdated,
  type SessionEvent,
  type Snapshot,
  type Subscribed,
  type Welcome,
} from "@tenonade/protocol";
import { LOCAL_HOST } from "../../shared/bridge";
import { t } from "../i18n";
import { logProtocol } from "./logging";
import type { OpenTransport, Transport } from "./transport";

/** 命令对应的成功结果，按协议的 commandResultTypes 推出。 */
type ResultOf<C extends Command> = Extract<CommandResult, { type: (typeof commandResultTypes)[C["type"]] }>;

/** 桌面端支持的全部跨机能力。实际可用的取与 daemon 协商后的交集。pluginPeer 只在 daemon 之间使用。 */
export const DESKTOP_FEATURES: Required<PeerFeatures> = {
  peerBinding: true, remoteDelegation: true, delegationSync: true, remoteAttention: true, plugins: true,
  remoteRun: true, pluginPeer: false, agentApproval: true, sessionCollaboration: true,
  attachments: true, sessionManagement: true, lanControl: true, projectDirectories: true, assistSettings: true, inputSuggestions: true,
  builtinPlugins: true, resultSubmission: false,
  inputCommands: true, fileSearch: true, projectRemoval: true, daemonControl: false, pluginPanels: true,
  usageHistory: true, contextRefresh: true, remoteProjects: true, instructionSettings: true, steerReferences: true,
  displaySettings: true, logManagement: true, superAgentSettings: true, topics: true, questionBatches: true, remoteMessages: false, sessionActivity: false, snapshotPaging: false, heartbeat: false, relayControl: true, hostRoutes: false, directChannel: false,
};

// 配对管理命令要求双方都支持 peerBinding。旧 daemon 可能忽略整条命令，不能试发。
const PEER_COMMANDS = new Set<Command["type"]>([
  "GetPeerIdentity", "PairPeer", "RegisterPeerTarget", "BindDelegationPeer", "ListPeers", "SetPeerEnabled", "GetPeerGrant", "SetPeerGrant", "ForgetPeer",
]);

// 插件命令和推送只在双方都协商了 plugins 时使用。
const PLUGIN_COMMANDS = new Set<Command["type"]>([
  "InspectPlugin", "InstallPlugin", "SetPluginEnabled", "RemovePlugin", "ListPlugins", "GetPluginView",
  "InvokePluginAction", "SetSessionPlugins",
]);

const CONTEXT_COMMANDS = new Set<Command["type"]>(["RefreshContext", "GetContextStatus", "GetContextSettings", "SetContextSettings"]);

const PANEL_COMMANDS = new Set<Command["type"]>(["GetPluginAsset", "OpenPluginPanel", "PluginPanelMessage", "ClosePluginPanel"]);

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "rejected" | "closed";

export class RequestError extends Error {
  constructor(readonly error: ProtocolError) {
    super(error.message ?? (error.type === "CommandError" ? error.code : error.type));
  }
}

export interface StreamHandlers {
  /** live 为 false 表示订阅或重连后补推的历史事件。 */
  onEvent(event: SessionEvent, live: boolean): void;
  /** 收到快照：调用方用它重建该会话的状态，之后的事件从 snapshot.cursor 之后继续。 */
  onSnapshot(snapshot: Snapshot): void;
  /** 每次订阅或重连后，补推的事件都处理完了。在这之前看到的状态可能是旧的。 */
  onLive?(): void;
}

export interface PanelHandlers {
  onMessage(payload: JsonValue): void;
  /** 插件停止或自己结束面板。连接断开时不通知，由连接状态说明。 */
  onEnd(reason?: string): void;
}

/** 打开着的面板。初始额度为 0，补多少就最多再收多少条。 */
export interface PanelStream {
  context: PluginContext;
  credit(count: number): void;
  send(payload: JsonValue): Promise<unknown>;
  /** closed 表示用户关掉了面板，没送到时失败。detached 只是暂时不看，不会失败。 */
  close(reason: "closed" | "detached"): Promise<unknown>;
}

export interface ClientOptions {
  open: OpenTransport;
  hostId?: string;
  onStatus?(status: ConnectionStatus, detail?: string): void;
  /** 电脑的名称和图标：握手时给一次，之后随任一端的修改更新。 */
  onDevice?(device: Device): void;
  /** 按收帧顺序交付目录和更新（含刷新命令返回的完整 Runtime），避免慢请求结束后旧目录覆盖新状态。 */
  onRuntimes?(update: ListRuntimesResult | RuntimeUpdated): void;
  /** 已订阅 ListPeers 时，对端状态和授权摘要的变化。 */
  onPeer?(peer: PeerTarget): void;
  /** 插件列表和单项更新，按收帧顺序交付（含命令返回的 PluginInfo）。 */
  onPlugins?(update: PluginList | PluginUpdated): void;
  /** 已订阅的插件视图有变化，需要重新读取。 */
  onPluginView?(change: PluginViewChanged): void;
  /** 已订阅的项目或任务列表有变化，需要重新读取。 */
  onListChanged?(list: "projects" | "sessions"): void;
  /** 每条流的额度窗口；消费掉一半后补发额度。 */
  creditWindow?: number;
  /** 第 n 次重连前的等待时间，超出后取最后一项。 */
  reconnectDelaysMs?: number[];
}

interface Subscription {
  sessionId: string;
  handlers: StreamHandlers;
  cursor: number;
  /** 订阅时日志已有的最大序号，之后的才是实时事件。 */
  highWater: number;
  streamId?: string;
  /** 补推的历史事件已处理完。 */
  caughtUp?: boolean;
  /** 自上次补发额度以来消费的条数。 */
  consumed: number;
  resyncing: boolean;
  active: boolean;
}

interface Pending {
  started: number;
  expected: CommandResult["type"];
  resolve(result: CommandResult): void;
  reject(error: Error): void;
}

export class ProtocolClient {
  readonly hostId: string;
  readonly creditWindow: number;
  /** 本次连接协商出的跨机能力，握手前全部为 false。 */
  features: Required<PeerFeatures> = negotiatePeerFeatures();
  /** 旧 daemon 不提供。 */
  daemon: Welcome["daemon"];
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
  private readonly panels = new Map<string, PanelHandlers>();

  constructor(private readonly options: ClientOptions) {
    this.hostId = options.hostId ?? LOCAL_HOST;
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
    this.dropConnection(t("client.closed"));
    transport?.close();
    this.setStatus("closed");
  }

  /** daemon 按请求 ID 持久化写回执，跨窗口、跨重启也不能复用。断线后结果不明时，用原来的 ID 重发同一条命令不会执行两次。
   *  signal 中止时让 daemon 停下，只用于读取类命令。 */
  request<C extends Command>(command: C, requestId: string = crypto.randomUUID(), signal?: AbortSignal): Promise<ResultOf<C>> {
    if (!this.transport || !this.ready) return Promise.reject(new Error(t("client.notConnected")));
    if (PEER_COMMANDS.has(command.type) && !this.features.peerBinding) {
      return Promise.reject(new RequestError({
        type: "CommandError", code: "PeerUnsupported", message: t("client.peerOld"),
      }));
    }
    if ((!this.features.inputCommands && command.type === "ListCommands") ||
      (!this.features.logManagement && (command.type === "GetLogStatus" || command.type === "SetTestLogging" || command.type === "ClearLogs")) ||
      (!this.features.superAgentSettings && command.type === "SetSuperAgentSettings") ||
      (!this.features.fileSearch && command.type === "SearchFiles") ||
      (!this.features.projectRemoval && command.type === "RemoveProject") ||
      (!this.features.lanControl && command.type === "SetLanEnabled") ||
      (!this.features.relayControl && (command.type === "GetRelayStatus" || command.type === "SetRelay")) ||
      (!this.features.builtinPlugins && command.type === "SetPluginEnabled" && (this.hostId !== LOCAL_HOST || command.autoBind !== undefined)) ||
      (!this.features.inputSuggestions && (command.type === "SuggestInput" || (command.type === "SetAssistSettings" && command.suggestion))) ||
      (!this.features.attachments && (command.type === "UploadAttachment" || command.type === "ReadAttachment" ||
        ((command.type === "SendTurn" || command.type === "SteerTurn") && command.attachments))) ||
      (!this.features.projectDirectories && (command.type === "ListDirectory" || (this.hostId !== LOCAL_HOST && command.type === "AddProject"))) ||
      (!this.features.pluginPanels && PANEL_COMMANDS.has(command.type)) ||
      (!this.features.usageHistory && command.type === "ListUsageRequests") ||
      (!this.features.steerReferences && command.type === "SteerTurn" && (command.references || command.remoteReferences)) ||
      (!this.features.questionBatches && (command.type === "SendTurn" || command.type === "SteerTurn") && command.answers) ||
      (!this.features.displaySettings && (command.type === "UpdateDevice" || command.type === "UpdateProject")) ||
      (!this.features.instructionSettings && (command.type === "GetInstructionSettings" || command.type === "SetInstructionSettings")) ||
      (!this.features.remoteProjects && (command.type === "ListRemoteProjects" ||
        ((command.type === "SendTurn" || command.type === "SteerTurn") && command.remoteReferences) ||
        ((command.type === "CreateSession" || command.type === "SetSessionPlugins") && command.plugins?.some((p) => p.remoteProjects)))) ||
      (!this.features.contextRefresh && CONTEXT_COMMANDS.has(command.type)) ||
      (!this.features.assistSettings && (command.type === "GetAssistSettings" || command.type === "SetAssistSettings"))) {
      return Promise.reject(new RequestError({
        type: "CommandError", code: "PeerUnsupported", message: t("client.upgrade"),
      }));
    }
    if (!this.features.sessionCollaboration && (
      command.type === "DecideDelegation" || ((command.type === "SendTurn" || command.type === "SteerTurn") && command.references) ||
      ((command.type === "CreateSession" || command.type === "SetSessionPlugins") && command.plugins?.some((p) => p.projectIds))
    )) return Promise.reject(new RequestError({
      type: "CommandError", code: "PeerUnsupported", message: t("client.collaborationOld"),
    }));
    if (!this.features.sessionManagement && (
      command.type === "UpdateSession" || command.type === "AddProject" ||
      (command.type === "ListSessions" && (command.includeArchived !== undefined || command.subscribe !== undefined)) ||
      (command.type === "ListProjects" && command.subscribe !== undefined)
    )) return Promise.reject(new RequestError({
      type: "CommandError", code: "PeerUnsupported", message: t("client.managementOld"),
    }));
    if ((PLUGIN_COMMANDS.has(command.type) || (command.type === "CreateSession" && command.plugins)) && !this.features.plugins) {
      return Promise.reject(new RequestError({
        type: "CommandError", code: "PluginsUnsupported", message: t("client.pluginsOld"),
      }));
    }
    // 远端 Run 的目录和带 remote 的创建、交接只在双方都协商了 remoteRun 时发送，不能退回本机执行。
    if ((command.type === "ListRemoteRuntimes" || ("remote" in command && command.remote)) && !this.features.remoteRun) {
      return Promise.reject(new RequestError({
        type: "CommandError", code: "RemoteRunUnsupported", message: t("client.remoteRunOld"),
      }));
    }
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, {
        started: performance.now(),
        expected: commandResultTypes[command.type],
        resolve: resolve as (result: CommandResult) => void,
        reject,
      });
      this.send({ type: "Request", requestId, command });
      signal?.addEventListener("abort", () => {
        if (!this.pending.delete(requestId)) return;
        this.send({ type: "Cancel", requestId });
        reject(signal.reason);
      }, { once: true });
    });
  }

  /** 订阅一个会话的事件流。重连后会自动按已处理到的 cursor 继续。返回取消订阅的函数。 */
  subscribe(sessionId: string, handlers: StreamHandlers, cursor = 0): () => void {
    this.unsubscribe(sessionId);
    const sub: Subscription = { sessionId, handlers, cursor, highWater: 0, consumed: 0, resyncing: false, active: true };
    this.subscriptions.set(sessionId, sub);
    if (this.ready) void this.openStream(sub);
    return () => {
      if (this.subscriptions.get(sessionId) === sub) this.unsubscribe(sessionId);
    };
  }

  async openPanel(command: OpenPluginPanel, handlers: PanelHandlers): Promise<PanelStream> {
    const { streamId, context } = await this.request(command);
    this.panels.set(streamId, handlers);
    return {
      context,
      credit: (credit) => { if (this.panels.has(streamId)) this.send({ type: "Credit", streamId, credit }); },
      send: (payload) => this.request({ type: "PluginPanelMessage", streamId, payload }),
      close: async (reason) => {
        if (!this.panels.delete(streamId)) return;
        if (reason === "closed") await this.request({ type: "ClosePluginPanel", streamId });
        else await this.request({ type: "Unsubscribe", streamId }).catch(() => {});
      },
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
    // 主机没给出水位时分不清历史和实时，一律当成历史。
    sub.highWater = subscribed.highWater ?? Infinity;
    sub.consumed = 0;
    sub.caughtUp = false;
    this.streams.set(subscribed.streamId, sub);
    // 每条流的初始额度为 0，先给满一个窗口。
    this.send({ type: "Credit", streamId: subscribed.streamId, credit: this.creditWindow });
    this.checkLive(sub);
  }

  private checkLive(sub: Subscription): void {
    if (sub.caughtUp || sub.cursor < sub.highWater) return;
    sub.caughtUp = true;
    sub.handlers.onLive?.();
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
      sub.handlers.onEvent(event, event.seq > sub.highWater);
      sub.cursor = event.seq;
      this.checkLive(sub);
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
    this.send({ type: "Hello", versions: PROTOCOL_VERSIONS, features: DESKTOP_FEATURES });
  }

  private onClose(reason: string): void {
    this.dropConnection(reason);
    this.scheduleReconnect(reason);
  }

  private dropConnection(reason: string): void {
    this.transport = undefined;
    this.ready = false;
    this.features = negotiatePeerFeatures();
    for (const request of this.pending.values()) request.reject(new Error(t("client.lost", { reason })));
    this.pending.clear();
    this.streams.clear();
    this.panels.clear();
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
    const started = "requestId" in message ? this.pending.get(message.requestId)?.started : undefined;
    logProtocol(this.hostId, "receive", message, line.length, started);
    if (!this.ready) return this.onHandshake(message);

    switch (message.type) {
      case "Response": {
        const request = this.pending.get(message.requestId);
        if (!request) return;
        this.pending.delete(message.requestId);
        if (message.result.type === request.expected) {
          if (message.result.type === "Device") this.options.onDevice?.(message.result);
          if (message.result.type === "ListRuntimesResult") this.options.onRuntimes?.(message.result);
          if (message.result.type === "Runtime") this.options.onRuntimes?.({ type: "RuntimeUpdated", runtime: message.result });
          if (message.result.type === "PluginList") this.options.onPlugins?.(message.result);
          if (message.result.type === "PluginInfo") {
            const plugin = message.result;
            this.options.onPlugins?.({ type: "PluginUpdated", pluginId: plugin.manifest.id, plugin });
          }
          request.resolve(message.result);
        } else request.reject(new Error(t("client.badResponse", { expected: request.expected, actual: message.result.type })));
        return;
      }
      case "Error": {
        const request = this.pending.get(message.requestId);
        if (!request) return;
        this.pending.delete(message.requestId);
        request.reject(new RequestError(message.error));
        return;
      }
      case "DeviceUpdated":
        return this.options.onDevice?.(message.device);
      case "RuntimeUpdated":
        return this.options.onRuntimes?.(message);
      case "PeerUpdated":
        return this.options.onPeer?.(message.peer);
      case "PluginUpdated":
        return this.options.onPlugins?.(message);
      case "PluginViewChanged":
        return this.options.onPluginView?.(message);
      case "ListChanged":
        return this.options.onListChanged?.(message.list);
      case "StreamData":
        return this.onStreamData(message.streamId, message.event);
      case "PluginPanelData":
        return this.panels.get(message.streamId)?.onMessage(message.payload);
      case "StreamEnd": {
        const panel = this.panels.get(message.streamId);
        if (this.panels.delete(message.streamId)) return panel!.onEnd(message.reason);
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
      this.setStatus("rejected", t("client.refused", { reason: message.reason }));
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
      this.dropConnection(t("client.versionMismatchShort"));
      transport?.close();
      this.stopped = true;
      this.setStatus("rejected", t("client.versionMismatch", { server: message.version, chosen: String(chosen) }));
      return;
    }
    this.features = negotiatePeerFeatures(DESKTOP_FEATURES, message.features);
    this.daemon = message.daemon;
    this.ready = true;
    this.everOpened = true;
    this.attempt = 0;
    if (message.device) this.options.onDevice?.(message.device);
    this.setStatus("open");
    for (const sub of this.subscriptions.values()) {
      if (!sub.resyncing) void this.openStream(sub);
    }
  }

  private send(message: Message): void {
    if (!this.transport) return;
    const line = JSON.stringify(message);
    logProtocol(this.hostId, "send", message, line.length);
    this.transport.send(line);
  }

  private setStatus(status: ConnectionStatus, detail?: string): void {
    globalThis.window?.tenon?.log?.({ kind: "connection", hostId: this.hostId, status });
    this.options.onStatus?.(status, detail);
  }
}
