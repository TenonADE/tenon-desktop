// 协议客户端：握手、按 requestId 关联请求、带 cursor 订阅会话事件、用 Credit 控制背压、
// 断线后按 cursor 重连补推、收到 SnapshotRequired 时拉快照。消息类型和解码都来自 @tenonade/protocol。
// 已配对的电脑同时试直连和中继，先用中继时继续尝试直连。
import {
  commandResultTypes,
  decodeMessage,
  negotiatePeerFeatures,
  negotiateVersion,
  PROTOCOL_VERSIONS,
  type ActivityNotice,
  type ActivitySummary,
  type Command,
  type CommandResult,
  type Device,
  type HostRoutes,
  type JsonValue,
  type ListChanged,
  type ListRuntimesResult,
  type OpenPluginPanel,
  type Message,
  type Partner,
  type PeerFeatures,
  type PeerTarget,
  type PluginContext,
  type PluginList,
  type ArtifactList,
  type TodoUpdated, type NoteUpdated,
  type ArtifactUpdated,
  type PluginUpdated,
  type PluginViewChanged,
  type ProtocolError,
  type RuntimeUpdated,
  type SessionEvent,
  type Snapshot,
  type Subscribed,
  type Welcome,
} from "@tenonade/protocol";
import { LOCAL_HOST, MAX_LINE_BYTES, type OpenFailure, type Route } from "../../shared/bridge";
import { t } from "../i18n";
import { logProtocol } from "./logging";
import { exceedsBytes } from "./text";
import { OpenError, type OpenTransport, type Transport } from "./transport";

/** 命令对应的成功结果，按协议的 commandResultTypes 推出。 */
type ResultOf<C extends Command> = Extract<CommandResult, { type: (typeof commandResultTypes)[C["type"]] }>;

/** 第 n 次重试前的等待时间，超出后取最后一项。 */
const RELAY_DELAYS = [1000, 2000, 5000, 10_000, 30_000];
/** 已经连上时再试更优途径，或版本不兼容时等对方更新的间隔。 */
const UPGRADE_DELAYS = [30_000, 60_000, 120_000, 300_000];
/** relay 限流时至少隔这么久。 */
const LIMITED_DELAY = 60_000;
const WELCOME_TIMEOUT = 10_000;

/** 桌面端支持的全部跨机能力。实际可用的取与 daemon 协商后的交集。peerRelay 只向本机声明。 */
export const DESKTOP_FEATURES: Required<PeerFeatures> = {
  sessionWorktree: true,
  peerBinding: true, remoteDelegation: true, delegationSync: true, remoteAttention: true, plugins: true,
  remoteRun: true, agentApproval: true, sessionCollaboration: true, sessionImport: true,
  attachments: true, artifactFiles: true, artifacts: true, workbench: true, resourceAccess: true, sessionImages: true, sessionManagement: true, readSync: true, lanControl: true, projectDirectories: true, projectSetup: true, assistSettings: true, inputSuggestions: true,
  builtinPlugins: true, resultSubmission: false,
  inputCommands: true, fileSearch: true, messageSearch: true, projectRemoval: true, daemonControl: false, pluginPanels: true,
  usageHistory: true, contextRefresh: true, remoteProjects: true, instructionSettings: true, questionCards: true, steerReferences: true,
  displaySettings: true, logManagement: true, logExport: true, superAgentSettings: true, topics: true, questionBatches: true, questionSkipping: true, remoteMessages: false, backgroundTasks: true, sessionActivity: true, sessionOverview: true, snapshotPaging: true, heartbeat: true, relayControl: true, relayService: true, relayEnrollment: true, hostRoutes: true, directAssist: true, directChannel: false, remoteUpdate: true, peerRelay: true, sessionOrganization: true, delegationGroups: false, projectAvatars: true, partners: true, favoriteModels: true, projectPlugins: true, proxySettings: true, sessionDeletion: true,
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

const PARTNER_COMMANDS = new Set<Command["type"]>(["ListPartners", "SavePartner", "RemovePartner"]);

const PANEL_COMMANDS = new Set<Command["type"]>(["GetPluginAsset", "OpenPluginPanel", "PluginPanelMessage", "ClosePluginPanel"]);

/**
 * 换途径时旧连接没等到结果就断了，可以在新连接上重发的命令。没列出的都不重发，新增命令先核对 daemon 再加进来。
 * 依据是 daemon 的 `api/connection.ts` 和 `core/core.ts`。
 *
 * 不重发的写操作：InvokePluginAction 直接调用插件，会再执行一次；SetPluginEnabled 会再次启停进程，停止期间还会报忙；
 * RemoveProject 第二次报项目不存在，也拿不回受影响的总管。
 */
const RESENDABLE = new Set<Command["type"]>([
  // 按请求 ID 写回执，重发得到第一次的结果。
  "CreateDirectory", "CreateSession", "ImportSession", "ForkSession", "OpenTopic", "UpdateSession", "DeleteSession", "UpdateGroup", "SetUnattended", "SendTurn", "SteerTurn", "CancelTurn", "StopBackgroundTask", "CancelSession",
  "DecideApproval", "AnswerQuestion", "SkipQuestion", "DecideDelegation", "CancelDelegation", "Handoff", "SetSessionPlugins", "SetDelegationTools",
  "SetGlobalDelegationTools", "SetSuperAgentSettings", "SetAssistSettings", "SetContextSettings",
  "SetInstructionSettings", "SetProxySettings", "SavePartner", "RemovePartner", "SetFavoriteModels", "RefreshContext", "UpdateRuntime",
  // 没有回执，只读取或重新探测。
  "ListWorktreeBranches",
  "ListProjects", "ListSessions", "ListImportableSessions", "ListRuntimes", "ListPlugins", "ListCommands", "ListDirectory", "PreviewProject", "ListRemoteProjects", "ListRemoteRuntimes",
  "ListDelegationTargets", "ListUsageRequests", "SummarizeUsage", "SearchFiles", "SearchMessages", "SuggestInput", "ReadHistory", "ReadAttachment", "ReadSessionImage", "ReadArtifactFile", "ListArtifacts", "GetArtifact", "ListTodos", "CreateTodo", "ListNotes", "GetNote", "SaveNote", "ReadAvatar", "ReadProjectAvatar",
  "GetSnapshot", "PreviewHandoff", "GetDelegationTree", "GetSessionInjections", "GetGlobalDelegationTools", "GetAssistSettings",
  "GetContextSettings", "GetContextStatus", "GetInstructionSettings", "GetProxySettings", "ListPartners", "GetLogStatus", "GetPluginView", "GetPluginAsset",
  "GetUpdateStatus", "RefreshRuntime", "RefreshQuota", "CheckRuntimeUpdate",
  // 没有回执，但重复执行结果相同：附件分段按位置去重，已有的项目和绑定原样返回，其余写入固定的值或清空。
  // StartUpdate 按 updateId 去重，参数相同就返回已有记录，不再执行，见 `../protocol/docs/v4.md` 的“更新电脑”。
  "UploadAttachment", "AddProject", "BindDelegationPeer", "UpdateProject", "UpdateDevice", "SetTestLogging", "ClearLogs", "StartUpdate",
]);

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
  onResync?(): void;
  /** 每次订阅或重连后，补推的事件都处理完了。在这之前看到的状态可能是旧的。 */
  onLive?(): void;
  /** daemon 拒绝了订阅或快照。断线不算，重连后会自动再试。 */
  onError?(error: RequestError): void;
}

export interface PanelHandlers {
  onMessage(payload: JsonValue): void;
  /** 插件停止或自己结束面板。连接断开时不通知，由连接状态说明。
   *  换途径后面板仍留在原来的连接上，那条断开时 lost 为 true，重新打开即可。 */
  onEnd(reason?: string, lost?: boolean): void;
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
  /** 可以用的途径，越靠前越优先。本机只有一条。 */
  routes?: readonly Route[];
  /** 换到更优的途径后会再次以 open 调用，按连接订阅的列表要重新读取。 */
  onStatus?(status: ConnectionStatus, detail?: string): void;
  /** 电脑的名称和图标：握手时给一次，之后随任一端的修改更新。 */
  onDevice?(device: Device): void;
  /** 按收帧顺序交付目录和更新（含刷新命令返回的完整 Runtime），避免慢请求结束后旧目录覆盖新状态。 */
  onRuntimes?(update: ListRuntimesResult | RuntimeUpdated): void;
  /** 这台电脑的全部搭档，按收帧顺序交付（含命令返回的列表）。 */
  onPartners?(partners: Partner[]): void;
  /** 已订阅 ListPeers 时，对端状态和授权摘要的变化。 */
  onPeer?(peer: PeerTarget): void;
  onNote?(update: NoteUpdated): void;
  onTodo?(update: TodoUpdated): void;
  onArtifact?(update: ArtifactUpdated | ArtifactList): void;
  /** 插件列表和单项更新，按收帧顺序交付（含命令返回的 PluginInfo）。 */
  onPlugins?(update: PluginList | PluginUpdated): void;
  /** 已订阅的插件视图有变化，需要重新读取。 */
  onPluginView?(change: PluginViewChanged): void;
  /** 已订阅的列表有变化，需要重新读取。 */
  onListChanged?(list: ListChanged["list"]): void;
  /** 后台服务永久删除了这批会话，应立即移除本地缓存并退出正打开的对应会话。 */
  onSessionsDeleted?(sessionIds: string[]): void;
  /** 订阅任务列表后，某个会话的活动摘要有变化，整条替换。 */
  onActivity?(activity: ActivitySummary, notices?: ActivityNotice[]): void;
  /** 电脑推送了最新地址，要立即保存。 */
  onRoutes?(routes: HostRoutes): void;
  /** 每条流的额度窗口；消费掉一半后补发额度。 */
  creditWindow?: number;
  /** 直连第 n 次重连前的等待时间，超出后取最后一项。 */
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
  retryTimer?: ReturnType<typeof setTimeout>;
  resyncing: boolean;
  active: boolean;
}

interface Pending {
  started: number;
  expected: CommandResult["type"];
  allArtifacts?: boolean;
  deletedTodo?: string;
  deletedNote?: string;
  resolve(result: CommandResult): void;
  reject(error: Error): void;
}

/** 一条连接，从拨号到断开。请求、流和面板都属于发起它们的那条连接。 */
interface Link {
  route: Route;
  transport?: Transport;
  /** 已完成 Hello/Welcome。 */
  ready: boolean;
  welcomeTimer?: ReturnType<typeof setTimeout>;
  pending: Map<string, Pending>;
  streams: Map<string, Subscription>;
  panels: Map<string, PanelHandlers>;
}

/** 一条途径的拨号和重试。 */
interface Dialer {
  /** 正在拨号的连接，连上或放弃后清空。 */
  link?: Link;
  timer?: ReturnType<typeof setTimeout>;
  /** 上次连上或断开后失败的次数。 */
  attempt: number;
  available: boolean;
  failure?: OpenError;
}

/** 限流计时独立于当前连接，换线和断线都不能提前重拨。 */
function limited(dialer: Dialer): boolean {
  return !!dialer.timer && dialer.failure?.failure === "relayLimited";
}

/** 等结果时连接断开。写操作可能已经执行。 */
class LinkLost extends Error {}

export class ProtocolClient {
  readonly hostId: string;
  readonly creditWindow: number;
  /** 本次连接协商出的跨机能力，握手前全部为 false。 */
  features: Required<PeerFeatures> = negotiatePeerFeatures();
  /** 旧 daemon 不提供。 */
  daemon: Welcome["daemon"];
  relayTier: Welcome["relayTier"];
  private readonly offered: Required<PeerFeatures>;
  private readonly reconnectDelays: number[];
  private readonly routes: readonly Route[];
  private readonly dialers: Map<Route, Dialer>;
  /** 正在用的连接。 */
  private link?: Link;
  /** 所有没关的连接，包括正在拨号的，和被取代后等在途请求结束的。 */
  private readonly links = new Set<Link>();
  private everOpened = false;
  private worktreeReconnect?: PromiseWithResolvers<void>;
  private stopped = false;
  /** 对方不再信任这台电脑，重新配对前不会再连。 */
  revoked = false;
  private readonly subscriptions = new Map<string, Subscription>();

  constructor(private readonly options: ClientOptions) {
    this.hostId = options.hostId ?? LOCAL_HOST;
    this.offered = { ...DESKTOP_FEATURES, peerRelay: this.hostId === LOCAL_HOST };
    this.creditWindow = options.creditWindow ?? 64;
    this.reconnectDelays = options.reconnectDelaysMs ?? [250, 500, 1000, 2000, 5000];
    this.routes = options.routes ?? ["direct"];
    this.dialers = new Map(this.routes.map((route) => [route, { attempt: 0, available: true }]));
  }

  /** 正在用的途径，只用来显示。 */
  get route(): Route | undefined {
    return this.link?.route;
  }

  /** 各条途径上次都没拨通，正在等下一次重试。连上后又断开、握手中断，或后台服务正在更新的不算。 */
  get failed(): boolean {
    return [...this.dialers.values()].every(({ failure }) => failure && failure.failure !== "handshake" && failure.failure !== "updating");
  }

  /** 没连上的原因，和显示的说明取自同一条途径。 */
  get failure(): OpenFailure | undefined {
    if (this.revoked) return "rejected";
    const failures = [...this.dialers.values()].filter(({ available }) => available).map(({ failure }) => failure?.failure);
    return failures.find((failure) => failure === "incompatible") ?? failures.findLast(Boolean);
  }

  /** 各条途径一起拨，谁先连上先用谁。更优的后连上时再换过去，见 adopt。 */
  start(): void {
    this.stopped = false;
    this.revoked = false;
    this.setStatus(this.everOpened ? "reconnecting" : "connecting");
    for (const route of this.routes) void this.dial(route);
  }

  stop(): void {
    this.halt(t("client.closed"));
    this.setStatus("closed");
  }

  /** 立即重试比现在更优的途径，还没连上时重试全部。
   *  默认只提前正在等待的重试，被 relay 限流的仍等够时间。换了地址或重新配对时用 force 从头再拨。 */
  retry(force = false): void {
    if (force && this.stopped) return this.start();
    for (const [route, dialer] of this.dialers) {
      if (this.link && this.rank(route) >= this.rank(this.link.route)) return;
      if (limited(dialer) || (!force && !dialer.timer)) continue;
      if (force) dialer.attempt = 0;
      void this.dial(route);
    }
  }

  private rank(route: Route): number {
    return this.routes.indexOf(route);
  }

  private halt(reason: string): void {
    this.stopped = true;
    for (const dialer of this.dialers.values()) this.reset(dialer);
    this.link = undefined;
    this.detach();
    for (const link of this.links) this.drop(link, reason);
  }

  /** daemon 按请求 ID 持久化写回执，跨窗口、跨重启也不能复用。换途径后只自动重发 RESENDABLE 里的命令。
   *  signal 中止时让 daemon 停下，只用于读取类命令。 */
  request<C extends Command>(command: C, requestId: string = crypto.randomUUID(), signal?: AbortSignal): Promise<ResultOf<C>> {
    const { link } = this;
    if (!link) return Promise.reject(new Error(t("client.notConnected")));
    if (PEER_COMMANDS.has(command.type) && !this.features.peerBinding) {
      return Promise.reject(new RequestError({
        type: "CommandError", code: "PeerUnsupported", message: t("client.peerOld"),
      }));
    }
    const resources = command.type === "SendTurn" || command.type === "SteerTurn" ? command.resourceReferences
      : command.type === "OpenTopic" ? command.message?.resourceReferences : undefined;
    if (resources?.some(ref => this.relayTier === "ordinary" ||
        !(ref.source ? this.features.resourceAccess : ref.pluginId === "workbench" && (ref.kind === "todo" || ref.kind === "note") ? this.features.workbench : this.features.artifacts)) ||
      (!this.features.backgroundTasks && command.type === "StopBackgroundTask") ||
      (!this.features.inputCommands && command.type === "ListCommands") ||
      (!this.features.logManagement && (command.type === "GetLogStatus" || command.type === "SetTestLogging" || command.type === "ClearLogs")) ||
      (!this.features.logExport && command.type === "ReadLogs") ||
      (!this.features.superAgentSettings && command.type === "SetSuperAgentSettings") ||
      (!this.features.fileSearch && command.type === "SearchFiles") ||
      (!this.features.messageSearch && command.type === "SearchMessages") ||
      (!this.features.sessionImport && (command.type === "ListImportableSessions" || command.type === "ImportSession")) ||
      (!this.features.projectRemoval && command.type === "RemoveProject") ||
      (!this.features.sessionDeletion && command.type === "DeleteSession") ||
      (!this.features.sessionWorktree && (command.type === "ListWorktreeBranches" || command.type === "CreateSession" && command.worktree)) ||
      (!this.features.lanControl && command.type === "SetLanEnabled") ||
      (!this.features.directAssist && (command.type === "GetDirectAssist" || command.type === "SetDirectAssist")) ||
      (!this.features.relayControl && (command.type === "GetRelayStatus" || command.type === "SetRelay")) ||
      (!this.features.relayEnrollment && (command.type === "ExportRelayKey" ||
        command.type === "SetRelay" && (command.claimCode !== undefined || command.autoIssue !== undefined) ||
        command.type === "CreatePairingOffer" && command.crossNetwork !== undefined)) ||
      // 旧 daemon 把空地址当成格式错误，会断开本机连接。
      (!this.features.peerRelay && command.type === "RegisterPeerTarget" && (command.relay || !command.addresses.length)) ||
      (!this.features.remoteUpdate && (command.type === "GetUpdateStatus" || command.type === "StartUpdate")) ||
      (!this.features.builtinPlugins && command.type === "SetPluginEnabled" && (this.hostId !== LOCAL_HOST || command.autoBind !== undefined)) ||
      (!this.features.inputSuggestions && (command.type === "SuggestInput" || (command.type === "SetAssistSettings" && command.suggestion))) ||
      ((!this.features.artifactFiles || this.relayTier === "ordinary") && command.type === "ReadArtifactFile") ||
      ((!this.features.resourceAccess || this.relayTier === "ordinary") &&
        (command.type === "GrantResource" || command.type === "GetTodo" || command.type === "ImportTodo")) ||
      ((!this.features.workbench || this.relayTier === "ordinary") &&
        (command.type === "GetTodo" || command.type === "ImportTodo" || command.type === "ListTodos" || command.type === "CreateTodo" || command.type === "UpdateTodo" || command.type === "DeleteTodo" ||
          command.type === "ListNotes" || command.type === "GetNote" || command.type === "FetchNote" || command.type === "SaveNote" ||
          command.type === "UpdateNote" || command.type === "DeleteNote" || command.type === "ReadArtifactFile" && command.source === "note")) ||
      ((!this.features.artifacts || this.relayTier === "ordinary") && (
        command.type === "ListArtifacts" || command.type === "GetArtifact" || command.type === "DeleteArtifact" ||
        command.type === "ReadArtifactFile" && command.source === "artifact")) ||
      (!this.features.sessionImages && command.type === "ReadSessionImage") ||
      (!this.features.attachments && (command.type === "UploadAttachment" || command.type === "ReadAttachment" ||
        ((command.type === "SendTurn" || command.type === "SteerTurn") && command.attachments))) ||
      ((!this.features.projectSetup || !this.features.projectDirectories || !this.features.projectAvatars || !this.features.displaySettings) &&
        (command.type === "PreviewProject" || command.type === "CreateDirectory" ||
         command.type === "AddProject" && command.settings || command.type === "UpdateProject" &&
         (command.avatarSource || command.avatarShape || command.expectedAvatarId || command.letterColor !== undefined || command.imageBackground !== undefined))) ||
      (!this.features.projectDirectories && (command.type === "ListDirectory" || (this.hostId !== LOCAL_HOST && command.type === "AddProject"))) ||
      (!this.features.pluginPanels && PANEL_COMMANDS.has(command.type)) ||
      (!this.features.usageHistory && command.type === "ListUsageRequests") ||
      (!this.features.steerReferences && command.type === "SteerTurn" && (command.references || command.remoteReferences)) ||
      (!this.features.questionSkipping && (command.type === "SkipQuestion" ||
        (command.type === "SendTurn" || command.type === "SteerTurn") && command.skipQuestions)) ||
      (!this.features.questionBatches && (command.type === "SendTurn" || command.type === "SteerTurn") && command.answers) ||
      (!this.features.displaySettings && (command.type === "UpdateDevice" || command.type === "UpdateProject")) ||
      (!this.features.questionCards && command.type === "SetInstructionSettings" && command.questionCards !== undefined) ||
      (!this.features.instructionSettings && (command.type === "GetInstructionSettings" || command.type === "SetInstructionSettings")) ||
      (!this.features.proxySettings && (command.type === "GetProxySettings" || command.type === "SetProxySettings")) ||
      (!this.features.remoteProjects && (command.type === "ListRemoteProjects" ||
        ((command.type === "SendTurn" || command.type === "SteerTurn") && command.remoteReferences) ||
        ((command.type === "CreateSession" || command.type === "SetSessionPlugins") && command.plugins?.some((p) => p.remoteProjects)))) ||
      (!this.features.contextRefresh && CONTEXT_COMMANDS.has(command.type)) ||
      (!this.features.partners && (PARTNER_COMMANDS.has(command.type) ||
        ((command.type === "SendTurn" || command.type === "SteerTurn") && command.partners))) ||
      (!this.features.favoriteModels && command.type === "SetFavoriteModels") ||
      (!this.features.readSync && command.type === "UpdateSession" && command.readSeq !== undefined) ||
      (!this.features.projectPlugins && command.type === "UpdateProject" && command.pluginIds) ||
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
    return this.requestOn(link, command, requestId, signal).catch(async (error) => {
      // 换了途径，旧连接没等到结果就断了：能重发的用同一个 ID 在新连接上重发。
      if (!(error instanceof LinkLost) || !RESENDABLE.has(command.type)) throw error;
      // 工作树可能已经建成。唯一连接断开时也保留创建中的草稿，等握手后核对同一请求。
      if (!this.link && command.type === "CreateSession" && command.worktree && !this.stopped && this.failure !== "incompatible") {
        await (this.worktreeReconnect ??= Promise.withResolvers<void>()).promise;
      }
      if (!this.link || this.link === link) throw error;
      return this.request(command, requestId, signal);
    });
  }

  /** 只在这条连接上请求，断开就失败。 */
  private requestOn<C extends Command>(
    link: Link, command: C, requestId: string = crypto.randomUUID(), signal?: AbortSignal,
  ): Promise<ResultOf<C>> {
    return new Promise((resolve, reject) => {
      link.pending.set(requestId, {
        started: performance.now(),
        expected: commandResultTypes[command.type],
        deletedNote: command.type === "DeleteNote" ? command.noteId : undefined,
        deletedTodo: command.type === "DeleteTodo" ? command.todoId : undefined,
        allArtifacts: command.type === "ListArtifacts" && Object.keys(command).length === 1,
        resolve: resolve as (result: CommandResult) => void,
        reject,
      });
      try {
        this.send(link, { type: "Request", requestId, command });
      } catch (error) {
        this.take(link, requestId);
        throw error;
      }
      signal?.addEventListener("abort", () => {
        if (!this.take(link, requestId)) return;
        this.send(link, { type: "Cancel", requestId });
        reject(signal.reason);
      }, { once: true });
    });
  }

  private take(link: Link, requestId: string): Pending | undefined {
    const request = link.pending.get(requestId);
    link.pending.delete(requestId);
    this.closeIfDone(link);
    return request;
  }

  /** 被取代的连接等在途的请求和打开着的面板都结束后关闭。 */
  private closeIfDone(link: Link): void {
    // 等请求方处理完结果，它可能接着登记面板。
    setTimeout(() => {
      if (link.ready && link !== this.link && !link.pending.size && !link.panels.size) this.drop(link, t("client.closed"));
    });
  }

  /** 新版直连/完整中继有完整侧栏状态，可以按需订阅。老版本沿用原有回放。 */
  get onDemand(): boolean {
    const f = this.features;
    return f.sessionManagement && f.sessionActivity && f.sessionOverview && f.snapshotPaging;
  }

  /** 订阅一个会话的事件流。重连后会自动按已处理到的 cursor 继续。返回取消订阅的函数。 */
  subscribe(sessionId: string, handlers: StreamHandlers, cursor = 0): () => void {
    this.unsubscribe(sessionId);
    const sub: Subscription = { sessionId, handlers, cursor, highWater: 0, consumed: 0, resyncing: false, active: true };
    this.subscriptions.set(sessionId, sub);
    if (this.link) {
      if (!cursor && (this.onDemand || this.relayTier === "ordinary" && this.features.snapshotPaging)) void this.resync(sub);
      else void this.openStream(this.link, sub);
    }
    return () => {
      if (this.subscriptions.get(sessionId) === sub) this.unsubscribe(sessionId);
    };
  }

  async openPanel(command: OpenPluginPanel, handlers: PanelHandlers): Promise<PanelStream> {
    const { link } = this;
    if (!link) throw new Error(t("client.notConnected"));
    if (!this.features.pluginPanels) {
      throw new RequestError({ type: "CommandError", code: "PeerUnsupported", message: t("client.upgrade") });
    }
    const { streamId, context } = await this.requestOn(link, command);
    link.panels.set(streamId, handlers);
    return {
      context,
      credit: (credit) => { if (link.panels.has(streamId)) this.send(link, { type: "Credit", streamId, credit }); },
      send: (payload) => this.requestOn(link, { type: "PluginPanelMessage", streamId, payload }),
      close: async (reason) => {
        if (!link.panels.delete(streamId)) return;
        if (reason === "closed") await this.requestOn(link, { type: "ClosePluginPanel", streamId });
        else await this.requestOn(link, { type: "Unsubscribe", streamId }).catch(() => {});
      },
    };
  }

  cursorOf(sessionId: string): number | undefined {
    return this.subscriptions.get(sessionId)?.cursor;
  }

  unsubscribe(sessionId: string): void {
    const sub = this.subscriptions.get(sessionId);
    if (!sub) return;
    clearTimeout(sub.retryTimer);
    sub.active = false;
    this.subscriptions.delete(sessionId);
    this.closeStream(sub);
  }

  private closeStream(sub: Subscription): void {
    const { link } = this;
    const { streamId } = sub;
    if (!link || !streamId) return;
    sub.streamId = undefined;
    link.streams.delete(streamId);
    this.requestOn(link, { type: "Unsubscribe", streamId }).catch(() => {});
  }

  private async openStream(link: Link, sub: Subscription, attempt = 0): Promise<void> {
    let subscribed: Subscribed;
    try {
      subscribed = await this.requestOn(link, { type: "Subscribe", sessionId: sub.sessionId, cursor: sub.cursor });
    } catch (error) {
      // 换线和断线由新连接接管，单条订阅失败先告诉界面，再只重试这一条。
      if (!sub.active || link !== this.link) return;
      // 恢复过旧备份时，不能反复提交超出水位的本地游标。
      if (sub.cursor && error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "InvalidCursor") {
        return this.resync(sub);
      }
      if (!attempt) this.loadFailed(sub, error);
      const delays = this.reconnectDelays;
      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 1000;
      sub.retryTimer = setTimeout(() => void this.openStream(link, sub, attempt + 1), delay);
      return;
    }
    // 等待期间换了途径，已在新连接上重新订阅，旧连接随后关闭。
    if (link !== this.link) return;
    if (!sub.active || this.subscriptions.get(sub.sessionId) !== sub) {
      this.requestOn(link, { type: "Unsubscribe", streamId: subscribed.streamId }).catch(() => {});
      return;
    }
    sub.streamId = subscribed.streamId;
    // 主机没给出水位时分不清历史和实时，一律当成历史。
    sub.highWater = subscribed.highWater ?? Infinity;
    sub.consumed = 0;
    sub.caughtUp = false;
    link.streams.set(subscribed.streamId, sub);
    // 每条流的初始额度为 0，先给满一个窗口。
    this.send(link, { type: "Credit", streamId: subscribed.streamId, credit: this.creditWindow });
    this.checkLive(sub);
  }

  private loadFailed(sub: Subscription, error: unknown): void {
    if (!(error instanceof RequestError)) return;
    console.warn(`读取会话 ${sub.sessionId} 失败`, error.error);
    if (sub.active) sub.handlers.onError?.(error);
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
    sub.handlers.onResync?.();
    this.closeStream(sub);
    try {
      const page = this.features.snapshotPaging;
      const snapshot = await this.request({ type: "GetSnapshot", sessionId: sub.sessionId, ...(page && { limit: 50 }) });
      if (!sub.active) return;
      sub.handlers.onSnapshot(snapshot);
      sub.cursor = snapshot.cursor;
    } catch (error) {
      this.loadFailed(sub, error);
      return; // 断线后重连会再次触发 SnapshotRequired。
    } finally {
      sub.resyncing = false;
    }
    if (this.link) await this.openStream(this.link, sub);
  }

  private onStreamData(link: Link, streamId: string, event: SessionEvent): void {
    const sub = link.streams.get(streamId);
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
      this.send(link, { type: "Credit", streamId, credit: sub.consumed });
      sub.consumed = 0;
    }
  }

  /** 用一条途径拨号，放弃它上一次的尝试。 */
  private async dial(route: Route): Promise<void> {
    const dialer = this.dialers.get(route)!;
    if (this.link && this.rank(route) >= this.rank(this.link.route)) return this.reset(dialer);
    this.cancel(dialer);
    const link: Link = { route, ready: false, pending: new Map(), streams: new Map(), panels: new Map() };
    dialer.link = link;
    this.links.add(link);
    let transport: Transport;
    try {
      transport = await this.options.open({
        onLine: (line) => {
          if (this.links.has(link)) this.onLine(link, line);
        },
        onClose: (reason) => this.onClose(link, reason),
      }, route);
    } catch (error) {
      if (dialer.link === link) this.onDialFailed(dialer, link, error instanceof OpenError ? error : new OpenError(error instanceof Error ? error.message : String(error)));
      return;
    }
    // 拨号期间已经放弃。
    if (dialer.link !== link) return transport.close();
    link.transport = transport;
    // 本机刚启动时可能要忙一会儿，不设时限。
    if (this.hostId !== LOCAL_HOST) link.welcomeTimer = setTimeout(() => this.onClose(link, t("client.noAnswer")), WELCOME_TIMEOUT);
    this.send(link, { type: "Hello", versions: PROTOCOL_VERSIONS, features: this.offered });
  }

  private onDialFailed(dialer: Dialer, link: Link, error: OpenError): void {
    dialer.link = undefined;
    this.drop(link, error.message);
    dialer.available = error.failure !== "unavailable";
    if (!dialer.available) return;
    if (error.failure === "rejected" && !this.link) {
      this.halt(error.message);
      this.revoked = true;
      return this.setStatus("rejected", error.message);
    }
    dialer.failure = error;
    this.retryLater(link.route);
    if (!this.link) this.setWaiting();
  }

  private retryLater(route: Route): void {
    const dialer = this.dialers.get(route)!;
    const failure = dialer.failure?.failure;
    if (failure === "relayUnsupported") return;
    const delays = this.link || failure === "incompatible" ? UPGRADE_DELAYS : route === "relay" ? RELAY_DELAYS : this.reconnectDelays;
    const delay = failure === "relayLimited" ? LIMITED_DELAY : delays[Math.min(dialer.attempt++, delays.length - 1)] ?? 1000;
    dialer.timer = setTimeout(() => void this.dial(route), delay);
  }

  private cancel(dialer: Dialer): void {
    clearTimeout(dialer.timer);
    dialer.timer = undefined;
    const { link } = dialer;
    dialer.link = undefined;
    if (link) this.drop(link, t("client.closed"));
  }

  private reset(dialer: Dialer): void {
    this.cancel(dialer);
    dialer.available = true;
    dialer.attempt = 0;
    dialer.failure = undefined;
  }

  /** 正在等待重试。任一途径确认版本不兼容就显示被拒绝，否则有 relay 时以 relay 的原因为准，它能区分电脑在不在线。 */
  private setWaiting(detail?: string): void {
    const failures = [...this.dialers.values()].filter((dialer) => dialer.available).map((dialer) => dialer.failure);
    const incompatible = failures.find((error) => error?.failure === "incompatible");
    if (incompatible) return this.setStatus("rejected", incompatible.message);
    this.setStatus(this.everOpened ? "reconnecting" : "connecting", detail ?? failures.findLast(Boolean)?.message);
  }

  /** 会话不再属于任何连接，下次连上时从处理到的位置重新订阅。 */
  private detach(): void {
    this.features = negotiatePeerFeatures();
    for (const sub of this.subscriptions.values()) {
      clearTimeout(sub.retryTimer);
      sub.streamId = undefined;
      sub.consumed = 0;
    }
  }

  /** 关闭一条连接，让等着它的请求和面板结束。 */
  private drop(link: Link, reason: string): void {
    if (!this.links.delete(link)) return;
    clearTimeout(link.welcomeTimer);
    link.transport?.close();
    link.streams.clear();
    for (const request of link.pending.values()) request.reject(new LinkLost(t("client.lost", { reason })));
    link.pending.clear();
    const panels = [...link.panels.values()];
    link.panels.clear();
    if (this.link) for (const panel of panels) panel.onEnd(undefined, true);
  }

  private onClose(link: Link, reason: string): void {
    const own = this.dialers.get(link.route)!;
    if (own.link === link) return this.onDialFailed(own, link, new OpenError(reason, "handshake"));
    if (link !== this.link) return this.drop(link, reason);
    this.link = undefined;
    this.detach();
    this.drop(link, reason);
    for (const [route, dialer] of this.dialers) {
      if (limited(dialer)) continue;
      this.reset(dialer);
      this.retryLater(route);
    }
    this.setWaiting(reason);
  }

  /**
   * 换用刚协商好的 next。它是第一条，或比正在用的更优，因为连上后只有更优的途径还在拨号。
   *
   * 新请求和订阅立即转到 next，订阅从处理到的位置接上。旧连接只等在途的请求和打开着的面板。
   */
  private adopt(next: Link, welcome: Welcome): void {
    const old = this.link;
    this.link = next;
    this.dialers.get(next.route)!.link = undefined;
    for (const [route, dialer] of this.dialers) {
      if (limited(dialer)) continue;
      if (this.rank(route) >= this.rank(next.route)) this.reset(dialer);
      // 更优的还在拨，之后按连上后的间隔重试。
      else dialer.attempt = 0;
    }
    this.detach();
    old?.streams.clear();
    this.features = negotiatePeerFeatures(this.offered, welcome.features);
    this.daemon = welcome.daemon;
    const changed = this.everOpened && (this.relayTier === "ordinary") !== (welcome.relayTier === "ordinary");
    this.relayTier = welcome.relayTier;
    if (changed) {
      for (const id of this.subscriptions.keys()) this.unsubscribe(id);
      // 基础中继升级直连时，旧连接仍要等在途写请求返回，避免主动取消已经开始的轮次。
      if (old && this.relayTier === "ordinary") this.drop(old, t("client.closed"));
    }
    if (this.features.heartbeat) next.transport!.heartbeat?.();
    this.everOpened = true;
    if (welcome.device) this.options.onDevice?.(welcome.device);
    const retained = [...this.subscriptions.values()];
    this.setStatus("open");
    for (const sub of retained) {
      if (!sub.active || sub.resyncing) continue;
      // 基础中继逐连接核对已展示的审批材料。重连先恢复首屏和未决请求。
      if (this.relayTier === "ordinary" && this.features.snapshotPaging || this.onDemand && !sub.cursor) void this.resync(sub);
      else void this.openStream(next, sub);
    }
    if (old) this.closeIfDone(old);
  }

  private onLine(link: Link, line: string): void {
    let message: Message | undefined;
    try {
      message = decodeMessage(JSON.parse(line));
    } catch {
      console.warn("忽略无法解码的消息");
      return;
    }
    if (!message) return; // 未知变体，按兼容规则跳过。
    const started = "requestId" in message ? link.pending.get(message.requestId)?.started : undefined;
    logProtocol(this.hostId, "receive", message, line.length, started);
    if (!link.ready) return this.onHandshake(link, message);
    // 被取代的连接只等响应和面板。它的推送在新连接上会重新得到，迟到的旧值不能盖掉新的。
    const options: Partial<ClientOptions> = link === this.link ? this.options : {};

    switch (message.type) {
      case "Response": {
        const request = this.take(link, message.requestId);
        if (!request) return;
        if (message.result.type === request.expected) {
          if (message.result.type === "Device") options.onDevice?.(message.result);
          if (message.result.type === "PartnerList") options.onPartners?.(message.result.partners);
          if (message.result.type === "ListRuntimesResult") options.onRuntimes?.(message.result);
          if (message.result.type === "Runtime") options.onRuntimes?.({ type: "RuntimeUpdated", runtime: message.result });
          if (message.result.type === "NoteResult") options.onNote?.({ type: "NoteUpdated", noteId: message.result.note.id, note: message.result.note });
          if (request.deletedNote) options.onNote?.({ type: "NoteUpdated", noteId: request.deletedNote });
          if (message.result.type === "TodoResult") options.onTodo?.({ type: "TodoUpdated", todoId: message.result.todo.id, todo: message.result.todo });
          if (request.deletedTodo) options.onTodo?.({ type: "TodoUpdated", todoId: request.deletedTodo });
          if (request.allArtifacts && message.result.type === "ArtifactList") options.onArtifact?.(message.result);
          if (message.result.type === "PluginList") options.onPlugins?.(message.result);
          if (message.result.type === "PluginInfo") {
            const plugin = message.result;
            options.onPlugins?.({ type: "PluginUpdated", pluginId: plugin.manifest.id, plugin });
          }
          request.resolve(message.result);
        } else request.reject(new Error(t("client.badResponse")));
        return;
      }
      case "Error": {
        const request = this.take(link, message.requestId);
        if (!request) return;
        request.reject(new RequestError(message.error));
        return;
      }
      case "DeviceUpdated":
        return options.onDevice?.(message.device);
      case "PartnersUpdated":
        return options.onPartners?.(message.partners);
      case "HostRoutes":
        return options.onRoutes?.(message);
      case "RuntimeUpdated":
        return options.onRuntimes?.(message);
      case "PeerUpdated":
        return options.onPeer?.(message.peer);
      case "NoteUpdated":
        if (this.features.workbench && this.relayTier !== "ordinary") options.onNote?.(message);
        return;
      case "TodoUpdated":
        if (this.features.workbench && this.relayTier !== "ordinary") options.onTodo?.(message);
        return;
      case "ArtifactUpdated":
        if (this.features.artifacts && this.relayTier !== "ordinary") options.onArtifact?.(message);
        return;
      case "PluginUpdated":
        return options.onPlugins?.(message);
      case "PluginViewChanged":
        return options.onPluginView?.(message);
      case "ListChanged":
        return options.onListChanged?.(message.list);
      case "SessionsDeleted":
        return options.onSessionsDeleted?.(message.sessionIds);
      case "ActivityUpdated":
        return options.onActivity?.(message.activity, message.notices);
      case "StreamData":
        return this.onStreamData(link, message.streamId, message.event);
      case "PluginPanelData":
        return link.panels.get(message.streamId)?.onMessage(message.payload);
      case "StreamEnd": {
        const panel = link.panels.get(message.streamId);
        if (link.panels.delete(message.streamId)) {
          this.closeIfDone(link);
          return panel!.onEnd(message.reason);
        }
        const sub = link.streams.get(message.streamId);
        link.streams.delete(message.streamId);
        if (sub?.streamId === message.streamId) sub.streamId = undefined;
        return;
      }
      default:
        return;
    }
  }

  private onHandshake(link: Link, message: Message): void {
    if (message.type !== "Reject" && message.type !== "Welcome") return;
    // 信任在加密握手时已经核对，这里的拒绝都是协议对不上。对方只支持更新的协议时，要更新的是这个 App。
    const refuse = (detail: string) => this.onDialFailed(this.dialers.get(link.route)!, link,
      new OpenError(message.versions.min > PROTOCOL_VERSIONS.max ? t("client.appOld") : detail, "incompatible"));
    if (message.type === "Reject") return refuse(t("client.refused", { reason: message.reason }));
    let chosen: number | null;
    try {
      chosen = negotiateVersion(PROTOCOL_VERSIONS, message.versions);
    } catch {
      chosen = null;
    }
    if (chosen !== message.version) {
      return refuse(t("client.versionMismatch"));
    }
    clearTimeout(link.welcomeTimer);
    link.ready = true;
    this.adopt(link, message);
  }

  private send(link: Link, message: Message): void {
    if (!link.transport) return;
    const line = JSON.stringify(message);
    // 主进程收到超长的帧会断开连接。这里先拦下，只让这一条请求失败。
    if (exceedsBytes(line, MAX_LINE_BYTES)) throw new RequestError({ type: "CommandError", code: "TooLarge", message: t("client.tooLarge") });
    logProtocol(this.hostId, "send", message, line.length);
    link.transport.send(line);
  }

  private setStatus(status: ConnectionStatus, detail?: string): void {
    if (status === "open" || status === "closed" || status === "rejected") {
      this.worktreeReconnect?.resolve();
      this.worktreeReconnect = undefined;
    }
    globalThis.window?.tenon?.log?.({ kind: "connection", hostId: this.hostId, status });
    this.options.onStatus?.(status, detail);
  }
}
