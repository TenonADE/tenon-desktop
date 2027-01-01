// 渲染层内的模拟 daemon：按协议收发 NDJSON 行，实现握手、请求、带 cursor 的事件流、
// Credit 背压和快照。界面开发（TENON_MOCK=1）和协议客户端测试都用它。
import { entryKind } from "../artifact-package";
import { replyTitles } from "../text";
import { demoArticle } from "./workbench-demo";
import { sameFolder } from "../sidebar-groups";
import {
  applyItemDelta,
  canRespondToItem,
  delegationItemStatus,
  isValidBatchResults,
  PROTOCOL_VERSIONS,
  sessionConfigError,
  unattendedDecision,
  type ArtifactDetail, type ResourceReference,
  type TodoSummary, type NotePreview,
  type ActivitySummary,
  type AnswerQuestion,
  type SkipQuestion,
  type ApprovalItem,
  type AssistSettings,
  type Attachment,
  type AvatarData,
  type AvatarUpdate,
  type ProjectAvatarUpdate,
  type UpdateProject,
  type Command,
  type CommandResult,
  type DecideApproval,
  type Device,
  type EndStatus,
  type Entity,
  type ForkSession,
  type Handoff,
  type HandoffPreview,
  type ImportableSession,
  type Injection,
  type Message,
  type MessageMatches,
  type OpenTopic,
  type Partner,
  type PartnerList,
  type PeerFeatures,
  type PluginInfo,
  type PluginManifest,
  type PluginViewChanged,
  type PluginViewContent,
  type Project,
  type ProtocolError,
  type QuestionBatchAnswers,
  type QuestionBatchItem,
  type QuestionItem,
  type RemoteRuntime,
  type RemoteTarget,
  type Run,
  type RelayStatus,
  type Runtime,
  type SearchMessages,
  type Session,
  type SessionConfig,
  type SessionDeleted,
  type SessionEvent,
  type SessionInjections,
  type SessionPlugin,
  type SessionItem,
  type Snapshot,
  type TopicProposalItem,
  type TopicResultItem,
  type Turn,
  type TurnError,
  type TrustedClient,
  type UnknownEvent,
  type UpdateDevice,
  type UpdateSession,
  type UsageRecord,
  type UsageUpdated,
  type UserMessageItem,
  type Welcome,
} from "@tenonade/protocol";
import { localized } from "../../i18n";
import { MAX_AVATAR } from "../avatar-image";
import { CHUNK, decodeBytes, encodeBytes, imageType } from "../attachments";
import type { OpenTransport, TransportHandlers } from "../transport";
import { carried, handedOff, totalTokens } from "./usage-demo";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventInput = DistributiveOmit<Exclude<SessionEvent, UnknownEvent>, "sessionId" | "seq">;
export type Reply = DecideApproval | AnswerQuestion | SkipQuestion;
type Handler<T extends Command["type"]> = (command: Extract<Command, { type: T }>) => CommandResult | Promise<CommandResult>;
export type CommandHandlers = { [T in Command["type"]]?: Handler<T> };

/** 带协议错误体的失败，例如 UnsupportedCapability 或带错误码的 CommandError。 */
export class MockError extends Error {
  constructor(readonly error: ProtocolError) {
    super(error.message ?? error.type);
  }
}

export const commandError = (code: string, message: string, sessionId?: string) =>
  new MockError({ type: "CommandError", code, message, ...(sessionId && { sessionId }) });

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
  activeTurn?: { id: string; abort: AbortController; startedAt?: number };
  /** 等待回答的审批和提问：条目 ID → 收到回答后继续播放。 */
  waiters: Map<string, (reply: Reply) => void>;
  /** 模型请求记录，从旧到新。 */
  requests: UsageRecord[];
  /** 本会话的委派工具注入偏好。 */
  delegationTools: boolean;
  /** load 时给样例会话改的标题、项目等字段，样例里后到的 SessionUpdated 同样套用。 */
  patch?: Partial<Session>;
}

/** 与 daemon 相同的估算：码点数除以 4 向上取整，工具按紧凑 JSON 逐个取整。 */
const estimate = (text: string) => Math.ceil([...text].length / 4);

function pluginInjections(manifest: PluginManifest): Injection[] {
  const source = `plugin:${manifest.id}`;
  const { instructions, tools = [] } = manifest.contributes.session ?? {};
  return [
    ...(instructions ? [{ kind: "instructions", source, name: "说明", estimatedTokens: estimate(instructions) }] : []),
    ...tools.map((tool) => ({ kind: "mcpTool", source, name: tool.name, estimatedTokens: estimate(JSON.stringify(tool)) })),
  ];
}

const digestOf = (path: string) => "sha256:" + [...path].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(64, "0");

interface Stream {
  id: string;
  sessionId: string;
  credit: number;
  queue: SessionEvent[];
}

function artifactMime(path: string) {
  const mime: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", md: "text/markdown",
    js: "text/javascript", css: "text/css", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml", json: "application/json" };
  return mime[path.split(".").at(-1)!.toLowerCase()] ?? "application/octet-stream";
}

function artifactSummary(detail: ArtifactDetail) {
  const { versions: _, ...summary } = detail;
  return summary;
}

interface Connection {
  uploads: Map<string, Map<string, { bytes: Uint8Array; received: number }>>;
  unifiedWorkbench?: boolean;
  handlers: TransportHandlers;
  streams: Map<string, Stream>;
  open: boolean;
  greeted: boolean;
  /** 协商了活动摘要，列表带摘要，订阅后推送变化。 */
  activity: boolean;
  /** 协商了永久删除能力，删除会话时推送 SessionsDeleted。 */
  deletion: boolean;
  /** 已用 ListRuntimes(subscribe) 订阅目录变更。 */
  runtimes: boolean;
  /** 已订阅变化的项目、任务列表。 */
  lists: Set<"projects" | "sessions">;
  /** 已用 ListPlugins(subscribe) 订阅插件变更。 */
  plugins: boolean;
  /** 已订阅视图变化的插件。 */
  views: Map<string, PluginViewChanged>;
}

export interface MockDaemonOptions {
  device?: Device;
  relayTier?: Welcome["relayTier"];
  /** Welcome 里返回的跨机能力；省略时模拟不支持跨机的旧 daemon。 */
  features?: PeerFeatures;
  /** 省略时模拟不提供版本的旧 daemon。 */
  daemon?: Welcome["daemon"];
  projects?: Project[];
  importable?: ImportableSession[];
  runtimes?: Runtime[];
  /** 收到 SendTurn 后要播放的内容；不提供时只记录 TurnStarted 和用户消息。 */
  onTurn?(sessionId: string, turn: Turn, signal: AbortSignal): void;
  /** 新会话的 RunStarted 延迟多久出现，用来展示“启动中”。 */
  runStartDelayMs?: number;
  /** 场景自定义的命令处理，例如 Runtime 刷新、额度和 CLI 更新。 */
  commands?: CommandHandlers;
  /** ListRemoteRuntimes 返回的出站 peer 目录。远端 Run 只记录目标，不模拟另一台机器。 */
  remoteRuntimes?: RemoteRuntime[];
  /** SearchFiles 能找到的文件，各项目相同。 */
  files?: string[];
  /** InspectPlugin 读本地目录得到的清单，undefined 表示目录里没有清单。 */
  pluginSource?(path: string): PluginManifest | undefined;
}

const parentOf = (session: Session) =>
  session.parentSessionId ?? session.topicOf ?? (session.delegatedFrom?.peerId ? undefined : session.delegatedFrom?.sessionId);

/** 按日志折叠出每个条目的最新值，保持首次出现的顺序。 */
export function itemsOf(log: readonly SessionEvent[]): SessionItem[] {
  const items = new Map<string, SessionItem>();
  for (const event of log) {
    if (event.type === "ItemAdded" || event.type === "ItemUpdated") items.set(event.item.id, event.item);
    if (event.type === "ItemDelta") items.set(event.itemId, applyItemDelta(items.get(event.itemId)!, event));
  }
  return [...items.values()];
}

function waiting(item?: SessionItem) {
  switch (item?.type) {
    case "approval": return item.status === "pending" && !item.reviewingSession;
    case "question": return item.status === "pending" && !item.submission;
    case "questionBatch": return item.status === "pending";
    case "delegation": return item.delegation.state === "queued" && !!item.delegation.permissionRequest && !item.delegation.permissionRequest.decision;
    default: return false;
  }
}

/** 按日志生成快照：条目、会话及历次 Run 和轮次的最新状态、最近一次用量。委派和交接随条目恢复。 */
export function snapshotOf(sessionId: string, log: readonly SessionEvent[]): Snapshot {
  const entities = new Map<string, Entity>();
  let usage: UsageUpdated | undefined;
  const end = (key: string, status: EndStatus, reason?: string, error?: TurnError, endedAt?: number) => {
    const entity = entities.get(key) as Run | Turn;
    entities.set(key, { ...entity, status, ...(reason ? { reason } : {}), ...(error ? { error } : {}), ...(endedAt !== undefined && { endedAt }) });
  };
  for (const event of log) {
    if (event.type === "SessionCreated" || event.type === "SessionUpdated") entities.set("session", event.session);
    if (event.type === "RunStarted") entities.set(`run:${event.run.id}`, event.run);
    if (event.type === "RunEnded") end(`run:${event.runId}`, event.status, event.reason);
    if (event.type === "TurnStarted") entities.set(`turn:${event.turn.id}`, event.turn);
    if (event.type === "TurnEnded") end(`turn:${event.turnId}`, event.status, event.reason, event.error, event.endedAt);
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

/** null 恢复默认，省略的不变。 */
function display<T extends Device | Project>(item: T, fallback: string, { name, icon }: Omit<UpdateDevice, "type">): T {
  return { ...item, ...(name !== undefined && { name: name ?? fallback }), ...(icon !== undefined && { icon: icon ?? undefined }) };
}

export class MockDaemon {
  /** 所有连接收到的客户端消息，测试用来检查 Subscribe 的 cursor 和 Credit。 */
  readonly received: Message[] = [];
  readonly sessions = new Map<string, MockSession>();
  projects: Project[];
  private createdFolders: string[] = [];
  /** 已移除的项目：任务保留但不列出，重新添加同一目录时恢复。 */
  private readonly removed: Project[] = [];
  readonly runtimes: Runtime[];
  globalDelegationTools = true;
  requireApproval = false;
  autoRefreshPercent = 65;
  partners: Partner[] = [];
  private baseInstructions = true;
  private questionCards = false;
  private systemProxy = true;
  online = true;
  private lanEnabled = false;
  private directAssist = false;
  private relay: RelayStatus = { type: "RelayStatus", enabled: false };
  private relayToken = "";
  private assistSettings: AssistSettings = { type: "AssistSettings", title: { mode: "auto" }, suggestion: { mode: "auto" } };
  private trustedClients: TrustedClient[] = [{
    clientId: "demo-client", name: "Demo tablet", publicKey: "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc", pairedAt: Date.now(),
  }];
  readonly resourcePeers = new Map<string, MockDaemon>();
  readonly todos = new Map<string, TodoSummary>();
  private readonly imports = new Map<string, string>();
  readonly artifacts = new Map<string, ArtifactDetail>();
  readonly artifactFiles = new Map<string, Uint8Array>();
  readonly plugins = new Map<string, PluginInfo>();
  /** 开始这些标题的提议时先失败一次，值为原因。 */
  readonly topicFailures = new Map<string, string>();
  /** 这些会话第一次订阅失败，值为原因；再订阅时慢一些，但能成功。 */
  readonly loadFailures = new Map<string, string>();
  /** 键为“插件 ID/视图 ID”，只属于某个任务的再加“/任务 ID”。 */
  readonly pluginViews = new Map<string, PluginViewContent>();
  /** 订阅时多补推这么多条已处理过的事件，用来测试客户端去重。 */
  replayOverlap = 0;
  private readonly connections = new Set<Connection>();
  /** 发送、插话和开话题的回执：请求 ID → 结果。同一 ID 再来时原样返回，不执行第二次。 */
  private readonly remoteExecution = new Map<string, boolean>();
  private readonly receipts = new Map<string, CommandResult>();
  private readonly files = new Map<string, { bytes: Uint8Array; received: number; attachment?: Attachment }>();
  /** 会话 ID → 上传的头像。 */
  private readonly avatars = new Map<string, AvatarData>();
  private nextId = 0;

  private device?: Device;

  constructor(private readonly options: MockDaemonOptions = {}) {
    this.device = options.device;
    this.projects = [...(options.projects ?? [])];
    this.runtimes = [...(options.runtimes ?? [])];
  }

  setOnline(online: boolean): void {
    this.online = online;
    if (!online) this.dropConnections();
  }

  open: OpenTransport = async (handlers) => {
    if (!this.online) throw new Error("Mock daemon offline");
    const connection: Connection = {
      handlers, uploads: new Map(), streams: new Map(), open: true, greeted: false, activity: false, deletion: false, runtimes: false, plugins: false, views: new Map(), lists: new Set(),
    };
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
    const id = crypto.randomUUID();
    const session: Session = { type: "Session", id, projectId, runtimeId, kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra };
    this.sessions.set(id, {
      session, run: this.newRun(session), runStarted: false, log: [], compactedThrough: 0, waiters: new Map(), requests: [], delegationTools,
    });
    this.append(id, { type: "SessionCreated", session });
    return session;
  }

  /** 不属于任何项目的私有目录。 */
  scratch(folder: "scratch" | "agents"): string {
    const id = this.id("scratch");
    return this.addProject({
      type: "Project", kind: "scratch", id, deviceId: this.options.device?.id ?? "dev-local", name: "临时工作区", path: `~/.tenon/${folder}/${id}`,
    }).id;
  }

  /** 总管在自己的目录里工作，projectIds 是它负责的本机项目。 */
  createAgent(runtimeId: string, projectIds: string[], extra: Partial<Session> = {}): Session {
    const projectId = this.scratch("agents");
    const [first, ...rest] = projectIds;
    return this.createSession(projectId, runtimeId, {
      plugins: this.managed(projectId, [{ pluginId: "super-agent", ...(first && { projectIds: [first, ...rest] }) }]), ...extra,
    });
  }

  /** 没有负责的本机项目时，记成总管自己的目录。 */
  private managed(projectId: string, bindings: SessionPlugin[]): SessionPlugin[] {
    return bindings.map((binding) => this.coordinates([binding]) ? { ...binding, projectIds: binding.projectIds ?? [projectId] } : binding);
  }

  private listChanged(list: "projects" | "sessions"): void {
    for (const connection of this.connections) {
      if (connection.lists.has(list)) this.deliver(connection, { type: "ListChanged", list });
    }
  }

  private setPartners(partners: Partner[]): PartnerList {
    this.partners = partners;
    this.broadcast({ type: "PartnersUpdated", partners });
    return { type: "PartnerList", partners };
  }

  private addProject(project: Project): Project {
    this.projects.push(project);
    this.listChanged("projects");
    return project;
  }

  /** 自己和本机的下级：原生子会话、本机委派的受托会话和话题。 */
  private family(sessionId: string): string[] {
    return [sessionId, ...[...this.sessions.values()]
      .filter(({ session }) => parentOf(session) === sessionId)
      .flatMap(({ session }) => this.family(session.id))];
  }

  private hidden(session: Session): boolean {
    if (session.archived || this.removed.some((project) => project.id === session.projectId)) return true;
    const parent = this.sessions.get(parentOf(session) ?? "")?.session;
    return !!parent && this.hidden(parent);
  }

  private busy(sessionId: string): boolean {
    const s = this.must(sessionId);
    return !!s.activeTurn || s.waiters.size > 0 || itemsOf(s.log).some((item) =>
      item.type === "delegation" && ["queued", "running"].includes(item.delegation.state));
  }

  private removeProject(projectId: string): CommandResult {
    const project = this.projects.find((item) => item.id === projectId);
    if (!project) throw commandError("NotFound", "没有这个项目");
    const sessions = [...this.sessions.values()].map((s) => s.session);
    const busy = sessions.find((session) => session.projectId === projectId && this.busy(session.id));
    if (busy) throw commandError("SessionBusy", "项目里有任务还在进行中", busy.id);
    this.projects.splice(this.projects.indexOf(project), 1);
    this.removed.push(project);
    const superAgentIds: string[] = [];
    for (const session of sessions) {
      if (!session.plugins?.some(({ projectIds }) => projectIds?.includes(projectId))) continue;
      superAgentIds.push(session.id);
      this.update(session.id, { ...session, plugins: session.plugins.map((binding) => {
        const [first = session.projectId, ...rest] = binding.projectIds?.filter((id) => id !== projectId) ?? [];
        return binding.projectIds ? { ...binding, projectIds: [first, ...rest] } : binding;
      }) });
    }
    this.listChanged("projects");
    this.listChanged("sessions");
    return { type: "ProjectRemoved", superAgentIds };
  }

  /** 取消归档自己和已归档的上级。 */
  private unarchive(sessionId: string | undefined): void {
    const session = this.sessions.get(sessionId ?? "")?.session;
    if (!session) return;
    this.unarchive(parentOf(session));
    if (!session.archived) return;
    const { archived: _, ...rest } = session;
    this.update(session.id, rest);
  }

  private groupMembers(groupId: string): Session[] {
    return [...this.sessions.values()].map(({ session }) => session).filter(({ group }) => group?.id === groupId);
  }

  private updateSession(command: UpdateSession): Session {
    const { session } = this.must(command.sessionId);
    if (session.readOnly) throw commandError("ReadOnlySession", "只读会话不能修改");
    const { title, pinned, pin, snoozedUntil, readSeq, group, archived } = command;
    if (archived && !session.topicOf && this.coordinates(session.plugins)) {
      throw commandError("Forbidden", "Domo sessions cannot be archived");
    }
    if (archived) {
      const family = this.family(session.id);
      if (family.some((id) => this.busy(id))) throw commandError("SessionBusy", "会话还在进行中");
      for (const id of family) {
        const { background, ...rest } = this.must(id).session;
        if (!background) continue;
        if (!command.stopBackground) throw commandError("BackgroundRunning", "后台命令还在运行", id);
        this.update(id, { ...rest, backgroundTasks: undefined });
      }
    }
    if (archived === false) this.unarchive(session.id);
    const current = this.must(command.sessionId).session;
    const scope = pinned === undefined ? pin : pinned ? "global" as const : null;
    const next: Session = {
      ...current,
      ...(title === undefined ? {} : { title, titleSource: "user" as const }),
      ...(scope === undefined ? {} : { pinned: scope === "global", pin: scope ? { scope, at: Date.now() } : undefined }),
      ...(readSeq === undefined ? {} : { readSeq: readSeq ?? undefined }),
      ...(snoozedUntil === undefined ? {} : { snoozedUntil: snoozedUntil ?? undefined }),
      ...(group === undefined ? {} : { group: group ? this.groupMembers(group.id)[0]?.group ?? { ...group, updatedAt: Date.now() } : undefined }),
      ...(archived ? { archived } : {}),
    };
    return JSON.stringify(next) === JSON.stringify(current) ? current : this.update(session.id, next);
  }

  private deleteSession(sessionId: string): SessionDeleted {
    if (!this.options.features?.sessionDeletion) throw commandError("PeerUnsupported", "daemon 不支持删除 Domo");
    const { session } = this.must(sessionId);
    if (session.readOnly || session.topicOf || !this.coordinates(session.plugins)) {
      throw commandError("Forbidden", "Only Domo sessions can be deleted");
    }
    const family = this.family(session.id);
    const [first, ...rest] = family;
    const dropped = new Set(family);
    for (const id of family) {
      const record = this.sessions.get(id);
      if (record) {
        record.activeTurn?.abort.abort();
        record.activeTurn = undefined;
        record.waiters.clear();
      }
      this.sessions.delete(id);
      this.avatars.delete(id);
    }
    for (const connection of this.connections) {
      for (const [streamId, stream] of [...connection.streams]) {
        if (!dropped.has(stream.sessionId)) continue;
        connection.streams.delete(streamId);
        this.deliver(connection, { type: "StreamEnd", streamId, reason: "deleted" });
      }
      if (connection.deletion && first) {
        this.deliver(connection, { type: "SessionsDeleted", sessionIds: [first, ...rest] });
      }
    }
    this.listChanged("sessions");
    return { type: "SessionDeleted", sessionIds: [first!, ...rest] };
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

  publishNote(id: string, input: { title?: string; markdown: string; url?: string; projectId?: string | null }, at = Date.now()) {
    const old = this.artifacts.get(id);
    const version = (old?.latestVersion ?? 0) + 1;
    const entry = "note.md";
    const bytes = new TextEncoder().encode(input.markdown);
    const info = { version, entry, totalBytes: bytes.length, fileCount: 1, createdAt: at };
    this.artifactFiles.set([id, version, entry].join("/"), bytes);
    const artifact: ArtifactDetail = {
      id, kind: "note", title: input.title ?? old?.title ?? input.markdown.trim().split("\n")[0]!.slice(0, 200),
      summary: input.markdown.replace(/^#+\s*|\*\*/gm, "").replace(/\s+/g, " ").slice(0, 180), url: input.url ?? old?.url, sessions: old?.sessions ?? [],
      projectId: input.projectId === undefined ? old?.projectId : input.projectId ?? undefined,
      entry, fileCount: 1, totalBytes: bytes.length, latestVersion: version, versions: [...old?.versions ?? [], info],
      createdAt: old?.createdAt ?? at, updatedAt: at,
    };
    this.setArtifact(id, artifact);
    return artifact;
  }

  private linkedArtifact(id: string) {
    const item = this.artifacts.get(id);
    if (!item) throw commandError("NotFound", "产物不存在");
    return { id, title: item.title };
  }

  setTodo(todoId: string, todo?: TodoSummary) {
    if (todo) this.todos.set(todoId, todo);
    else this.todos.delete(todoId);
    for (const connection of this.connections) {
      if (connection.unifiedWorkbench) this.deliver(connection, { type: "TodoUpdated", todoId, todo });
    }
  }

  setArtifact(artifactId: string, artifact?: ArtifactDetail) {
    if (artifact) this.artifacts.set(artifactId, artifact);
    else this.artifacts.delete(artifactId);
    for (const todo of this.todos.values()) {
      if (todo.artifact?.id === artifactId && !todo.artifact.deviceId && todo.artifact.title !== artifact?.title) {
        this.setTodo(todo.id, { ...todo, artifact: artifact && { id: artifactId, title: artifact.title } });
      }
    }
    for (const connection of this.connections) {
      if (connection.unifiedWorkbench) this.deliver(connection, { type: "ArtifactUpdated", artifactId,
        ...(artifact && { artifact: artifactSummary(artifact) }) });
    }
  }

  /** 替换或移除（plugin 省略）一个插件，推给已订阅插件列表的连接。 */
  setPlugin(pluginId: string, plugin?: PluginInfo): PluginInfo | undefined {
    if (plugin) this.plugins.set(pluginId, plugin);
    else this.plugins.delete(pluginId);
    for (const connection of this.connections) {
      if (connection.plugins) this.deliver(connection, { type: "PluginUpdated", pluginId, ...(plugin ? { plugin } : {}) });
    }
    return plugin;
  }

  /** 改写插件视图，通知已订阅的连接重新读取。 */
  setPluginView(pluginId: string, viewId: string, content: PluginViewContent, sessionId?: string): void {
    this.pluginViews.set([pluginId, viewId, sessionId].filter(Boolean).join("/"), content);
    for (const connection of this.connections) {
      for (const change of connection.views.values()) {
        if (change.pluginId === pluginId && change.viewId === viewId && (sessionId ?? change.sessionId) === change.sessionId) this.deliver(connection, change);
      }
    }
  }

  private coordinates(bindings: SessionPlugin[] = []): boolean {
    return bindings.some(({ pluginId }) => this.plugins.get(pluginId)?.manifest.contributes.coordinator);
  }

  plugin(id: string): PluginInfo {
    const plugin = this.plugins.get(id);
    if (!plugin) throw commandError("NotFound", `没有插件 ${id}`);
    return plugin;
  }

  private pluginSource(path: string): PluginManifest {
    const manifest = this.options.pluginSource?.(path);
    if (!manifest) throw commandError("InvalidPlugin", `${path} 下没有 tenon-plugin.json`);
    return manifest;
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
    this.sessions.set(session.id, { session, runStarted: false, log: [], compactedThrough: 0, waiters: new Map(), requests: [], delegationTools: true, patch });
    this.append(session.id, { type: "SessionCreated", session });
    this.replay(events.slice(1));
    return session.id;
  }

  /** 按原序号追加事件，用于在 load 之后接着播放同一份日志的后半段。 */
  replay(events: readonly SessionEvent[]): void {
    for (const event of events) {
      const patch = this.sessions.get(event.sessionId)?.patch;
      this.append(event.sessionId, (event.type === "SessionUpdated" && patch ? { ...event, session: { ...event.session, ...patch } } : event) as EventInput);
    }
  }

  startRun(sessionId: string): void {
    const s = this.must(sessionId);
    if (s.runStarted && s.run?.status === "running") return;
    if (!s.run || s.run.status !== "running") s.run = this.newRun(s.session);
    this.append(sessionId, { type: "RunStarted", run: s.run });
  }

  resourceOwner({ kind, id, source }: ResourceReference): MockDaemon {
    if (!source) return this;
    const owner = this.resourcePeers.get(source.deviceId);
    if (!owner) throw commandError("PeerNotLinked", "还没添加电脑");
    if (!owner.online) throw commandError("TargetOffline", "电脑之间连不上");
    if (!owner.plugins.get("workbench")?.enabled) throw commandError("PluginUnavailable", "工作台已关闭");
    if (!(kind === "todo" ? owner.todos : owner.artifacts).has(id)) throw commandError("NotFound", "引用不存在");
    return owner;
  }

  private checkReferences(refs: Turn["resourceReferences"]) {
    for (const ref of refs ?? []) {
      if (ref.pluginId !== "workbench") continue;
      const owner = this.resourceOwner(ref);
      if (ref.kind === "todo" && !owner.todos.has(ref.id) || ref.kind === "artifact" && !owner.artifacts.has(ref.id)) throw commandError("NotFound", "引用不存在");
      if (ref.start && owner.todos.get(ref.id)?.status === "completed") throw commandError("InvalidArguments", "待办已完成");
    }
  }

  private useResources(session: Session, refs: Turn["resourceReferences"]) {
    const project = this.projects.find(p => p.id === session.projectId && p.kind !== "scratch");
    const deviceId = this.device?.id ?? "dev-local";
    const usedAt = Date.now();
    for (const ref of refs ?? []) {
      if (ref.pluginId !== "workbench") continue;
      const recent = { deviceId, sessionId: session.id, title: session.title ?? ref.title, usedAt };
      const sessions = (item: TodoSummary | ArtifactDetail) => [recent, ...item.sessions.filter(s => s.sessionId !== session.id || s.deviceId !== deviceId)].slice(0, 128);
      const owner = this.resourceOwner(ref);
      const todo = ref.kind === "todo" && owner.todos.get(ref.id);
      if (todo && ref.start) owner.setTodo(ref.id, { ...todo, sessions: sessions(todo), updatedAt: usedAt,
        status: "inProgress", projectId: ref.source ? todo.projectId : todo.projectId ?? project?.id });
      const artifact = ref.kind === "artifact" && owner.artifacts.get(ref.id);
      if (artifact) owner.setArtifact(ref.id, { ...artifact, sessions: sessions(artifact), updatedAt: usedAt });
    }
  }

  /** 开始一轮并写入用户消息；autoplay 为 true 时交给 onTurn 播放回复。 */
  startTurn(sessionId: string, text: string, config?: SessionConfig, autoplay = true, references?: Turn["references"],
    attachments?: UserMessageItem["attachments"], remoteReferences?: Turn["remoteReferences"], replyFrom?: string,
    answersTo?: UserMessageItem["answersTo"], partners?: Turn["partners"], resourceReferences?: Turn["resourceReferences"],
    referenceTitles?: UserMessageItem["referenceTitles"]): { turn: Turn; signal: AbortSignal } {
    const s = this.must(sessionId);
    this.checkReferences(resourceReferences);
    s.activeTurn?.abort.abort();
    if (!s.run || s.run.status !== "running") this.startRun(sessionId);
    this.unarchive(sessionId);
    if (!s.session.title && !s.session.titleSource) {
      // 和真实 daemon 一样，取第一行的前 40 个字。
      this.update(sessionId, { ...s.session, title: text.trimStart().match(/^.{1,40}/u)?.[0].trimEnd() ?? attachments?.[0].name ?? resourceReferences?.[0].title, titleSource: "prompt" });
    }
    const turn: Turn = {
      type: "Turn",
      id: this.id("turn"),
      runId: s.run!.id,
      text,
      config: config ?? s.session.config,
      ...(references && { references }), ...(remoteReferences && { remoteReferences }), ...(resourceReferences && { resourceReferences }), ...(partners && { partners }), ...(replyFrom && { replyFrom }),
      status: "running",
      // 预先写好的历史瞬间播完，不记时间。
      ...(autoplay && { startedAt: Date.now() }),
    };
    this.append(sessionId, { type: "TurnStarted", turn });
    this.append(sessionId, { type: "ItemAdded", item: {
      type: "userMessage", id: this.id("u"), turnId: turn.id, status: "completed", text, startedAt: turn.startedAt,
      ...(referenceTitles && { referenceTitles }),
      ...(references && { references }), ...(remoteReferences && { remoteReferences }), ...(resourceReferences && { resourceReferences }), ...(partners && { partners }), ...(attachments && { attachments }), ...(replyFrom && { replyFrom }), ...(answersTo && { answersTo }),
    } });
    if (resourceReferences) this.useResources(s.session, resourceReferences);
    const signal = s.activeTurn!.abort.signal;
    if (autoplay) this.options.onTurn?.(sessionId, turn, signal);
    return { turn, signal };
  }

  /** 结束一轮：先收尾这一轮还没结束的条目，待答请求标为失效。 */
  endTurn(sessionId: string, turnId: string, status: EndStatus, reason?: string, error?: TurnError): void {
    const s = this.must(sessionId);
    const timed = s.activeTurn?.id === turnId && s.activeTurn.startedAt !== undefined;
    // 停掉还在播放的回复，免得继续写进已经结束的条目。
    if (s.activeTurn?.id === turnId) s.activeTurn.abort.abort();
    for (const item of itemsOf(s.log)) {
      // 委派卡片的状态跟随受托会话，提问卡等用户的下一句话，都不随发起轮结束。
      if (item.turnId !== turnId || item.type === "delegation" || item.type === "questionBatch") continue;
      if ((item.type === "approval" || item.type === "question") && item.status === "pending") {
        s.waiters.delete(item.id);
        this.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "expired" } });
      } else if (item.status === "pending" || item.status === "running") {
        this.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "cancelled" } as SessionItem });
      }
    }
    this.append(sessionId, { type: "TurnEnded", turnId, status, ...(reason ? { reason } : {}), ...(error ? { error } : {}), ...(timed && { endedAt: Date.now() }) });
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
      this.append(sessionId, { type: "ItemAdded", item: { ...item, startedAt: Date.now() } });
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

  /** 用户 @ 的搭档，名字以保存的为准。 */
  private mentioned(partners: Turn["partners"]): Turn["partners"] {
    return partners?.map(({ id }) => {
      const partner = this.partners.find((item) => item.id === id);
      if (!partner) throw commandError("NotFound", "Unknown partner");
      return { id, name: partner.name };
    }) as Turn["partners"];
  }

  private injections(sessionId: string): SessionInjections {
    const s = this.must(sessionId);
    const enabled = !s.session.readOnly && s.session.canDelegate && this.globalDelegationTools && s.delegationTools;
    const mentioned = !enabled && !s.session.readOnly && itemsOf(s.log).some((item) => item.type === "userMessage" && item.partners);
    const plugins = [...this.plugins.values()].flatMap((plugin) => plugin.enabled &&
      (plugin.autoBind || s.session.plugins?.some((p) => p.pluginId === plugin.manifest.id) ||
        this.projects.find(({ id }) => id === s.session.projectId)?.pluginIds?.includes(plugin.manifest.id)) ? pluginInjections(plugin.manifest) : []);
    const role = s.session.superAgentSettings?.roleInstructions;
    const agent = s.session.plugins?.find(({ pluginId }) => this.plugins.get(pluginId)?.enabled && this.coordinates([{ pluginId }]));
    const items = [...(enabled || mentioned ? DELEGATION_TOOLS : []), ...plugins, ...(agent && role ? [{
      source: `plugin:${agent.pluginId}`, name: "roleInstructions", kind: "prompt" as const, estimatedTokens: Math.ceil([...role].length / 4),
    }] : [])];
    return {
      type: "SessionInjections",
      sessionId,
      delegationToolsEnabled: enabled,
      ...(mentioned && { partnerToolsEnabled: true }),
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
    if (s.session.topicOf || this.coordinates(s.session.plugins)) throw commandError("Forbidden", "Open a topic from this message instead");
    if (s.activeTurn) throw commandError("SessionBusy", "会话正在运行，等这一轮结束再分叉");
    const { projectId, runtimeId, config, canDelegate, title } = s.session;
    const session = this.createSession(projectId, runtimeId, {
      config,
      canDelegate,
      title: command.title ?? `${title ?? "未命名会话"}（分叉）`,
      forkedFrom: this.forkPoint(s, command.at, command.replayBudgetTokens),
    }, s.delegationTools);
    setTimeout(() => this.startRun(session.id), this.options.runStartDelayMs ?? 0);
    return session;
  }

  private forkPoint(s: MockSession, at: ForkSession["at"], budget = 16_000): NonNullable<Session["forkedFrom"]> {
    const terminal = (item: SessionItem) => !["pending", "running"].includes(item.status);
    const throughSeq = at.kind === "turn"
      ? s.log.find((event) => event.type === "TurnEnded" && event.turnId === at.id)?.seq
      : s.log.find((event) => (event.type === "ItemAdded" || event.type === "ItemUpdated")
        && event.item.id === at.id && terminal(event.item))?.seq;
    if (throughSeq === undefined) throw commandError("InvalidForkPoint", "分叉点不存在或还没结束");
    const chars = itemsOf(s.log.slice(0, throughSeq))
      .reduce((sum, item) => sum + (item.type === "userMessage" || item.type === "agentMessage" ? item.text.length : 0), 0);
    return {
      sessionId: s.session.id, at, throughSeq, method: "replay",
      replayedTokens: Math.min(Math.ceil(chars / 4), budget), replayBudgetTokens: budget,
    };
  }

  /** 开话题。提议项已经开始时返回原话题，创建失败时仍可重试。 */
  openTopic({ sessionId, at, continueFrom, archivePrevious, proposal, title, message, ...chosen }: Omit<OpenTopic, "type">): Session {
    const main = this.must(sessionId);
    if (main.session.readOnly) throw commandError("ReadOnlySession", "只读会话不能开话题");
    if (main.session.topicOf) throw commandError("Forbidden", "Topics cannot open topics");
    if (!this.coordinates(main.session.plugins)) throw commandError("Forbidden", "Only Domo sessions can open topics");
    const card = proposal && itemsOf(main.log).find((item): item is TopicProposalItem => item.type === "topicProposal" && item.id === proposal.itemId);
    const topic = card?.topics.find(({ id }) => id === proposal!.topicId);
    if (proposal && !topic) throw commandError("NotFound", "没有这项提议");
    if (topic?.topicSessionId) return this.must(topic.topicSessionId).session;

    const { runtimeId, remote } = chosen.runtimeId ? { runtimeId: chosen.runtimeId, remote: undefined } : main.session;
    const { permissionMode } = main.session.config;
    const config = chosen.config ?? (runtimeId === main.session.runtimeId ? main.session.config : permissionMode && this.runtime(runtimeId).capabilities.permissionModes.includes(permissionMode) ? { permissionMode } : {});
    if (!remote) {
      const runtime = this.runtime(runtimeId);
      const error = sessionConfigError(runtime, config);
      if (error) throw new MockError(error);
    }
    const previous = continueFrom === undefined ? undefined : this.must(continueFrom).session;
    if (previous && previous.topicOf !== sessionId) throw commandError("InvalidArguments", "不是这个 Domo 的话题");
    if (previous && this.busy(previous.id)) throw commandError("SessionBusy", "旧话题还在进行中");
    const forkedFrom = at && this.forkPoint(main, at);
    const attachments = this.attached({ ...main.session, remote }, message?.attachments);
    const partners = this.mentioned(message?.partners);
    const failure = topic && this.topicFailures.get(topic.title);
    if (failure) {
      this.topicFailures.delete(topic.title);
      throw commandError("RuntimeFailed", failure);
    }

    const name = title ?? topic?.title;
    const plugins = main.session.plugins?.filter((binding) => !this.coordinates([binding]));
    const session = this.createSession(main.session.projectId, runtimeId, {
      topicOf: sessionId, canDelegate: false, config,
      ...(remote && { remote }), ...(plugins?.length && { plugins }), ...(forkedFrom && { forkedFrom }),
      ...(name && { title: name, titleSource: topic ? "delegation" as const : "user" as const }),
    }, false);
    this.startRun(session.id);
    if (previous) this.append(session.id, { type: "ItemAdded", item: this.refreshItem() });
    if (previous && archivePrevious) this.update(previous.id, { ...previous, archived: true });
    if (card && topic) {
      const topics = card.topics.map((item) => item === topic ? { ...item, topicSessionId: session.id } : item) as TopicProposalItem["topics"];
      this.append(sessionId, { type: "ItemUpdated", item: { ...card, topics } });
      this.startTurn(session.id, topic.message, undefined, true, undefined, undefined, undefined, sessionId);
    } else if (message) {
      this.startTurn(session.id, message.text, undefined, true, message.references, attachments, message.remoteReferences,
        undefined, undefined, partners, message.resourceReferences, message.referenceTitles);
    }
    return this.must(session.id).session;
  }

  /** 话题交回结论：两边各写一条，空闲的主对话随后开新一轮收下。delivered 为 false 时停在还没送达。 */
  submitTopic(sessionId: string, turnId: string, content: Pick<TopicResultItem, "conclusion" | "evidence" | "noEvidenceReason" | "tasks" | "files">, delivered = true): TopicResultItem {
    const { session, log } = this.must(sessionId);
    const mainSessionId = session.topicOf!;
    const base: Omit<TopicResultItem, "id"> = {
      type: "topicResult", status: "completed", topicSessionId: sessionId, mainSessionId, ...content,
      revision: itemsOf(log).filter((item) => item.type === "topicResult").length + 1,
      recordPath: `${this.projects.find(({ id }) => id === session.projectId)?.path}/topics/${session.title}`,
    };
    this.append(sessionId, { type: "ItemAdded", item: { ...base, id: this.id("result"), turnId } });
    const item: TopicResultItem = { ...base, id: this.id("result") };
    this.append(mainSessionId, { type: "ItemAdded", item });
    if (delivered) this.deliverTopic(mainSessionId, item);
    return item;
  }

  /** Agent 提一批问题，合成一张等用户处理的提问卡。 */
  askQuestions(sessionId: string, turnId: string, questions: QuestionBatchItem["questions"]): string {
    const id = this.id("batch");
    this.append(sessionId, { type: "ItemAdded", item: { type: "questionBatch", id, turnId, status: "pending", questions } });
    return id;
  }

  /** 主对话收下一次交回：正在回复时并入当前轮，否则开新一轮。 */
  private deliverTopic(sessionId: string, item: TopicResultItem): void {
    const s = this.must(sessionId);
    const turnId = s.activeTurn?.id ?? this.id("turn");
    const opened = !s.activeTurn;
    if (opened) this.append(sessionId, { type: "TurnStarted", turn: { type: "Turn", id: turnId, runId: s.run!.id, text: item.conclusion, config: s.session.config, status: "running" } });
    this.append(sessionId, { type: "ItemUpdated", item: { ...item, deliveredToTurnId: turnId } });
    if (!opened) return;
    this.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: this.id("msg"), turnId, status: "completed", text: "结论收到，我接着安排后面的活。" } });
    this.endTurn(sessionId, turnId, "completed");
  }

  private refreshItem(): SessionItem {
    return {
      type: "contextRefresh", id: this.id("refresh"), status: "completed", trigger: "manual", sections: carried,
      estimatedTokens: totalTokens(carried),
    };
  }

  /** 已写入日志的条目在被回答后继续播放。 */
  onReply(sessionId: string, itemId: string, then: (reply: Reply) => void): void {
    this.must(sessionId).waiters.set(itemId, then);
  }

  append(sessionId: string, input: EventInput): SessionEvent {
    const s = this.must(sessionId);
    const event = { ...input, sessionId, seq: s.log.length + 1 } as SessionEvent;
    s.log.push(event);
    if (event.type === "SessionUpdated") s.session = event.session;
    if (event.type === "RunStarted") {
      s.run = event.run;
      s.runStarted = true;
    }
    if (event.type === "RunEnded" && s.run?.id === event.runId) s.run = { ...s.run, status: event.status };
    if (event.type === "TurnStarted") s.activeTurn = { id: event.turn.id, abort: new AbortController(), startedAt: event.turn.startedAt };
    if (event.type === "TurnEnded" && s.activeTurn?.id === event.turnId) s.activeTurn = undefined;
    if (event.type === "UsageUpdated" && event.request) {
      s.requests.push({
        sessionId, runtimeId: s.session.runtimeId, runId: event.runId, ...(s.activeTurn && { turnId: s.activeTurn.id }), request: event.request,
      });
    }
    if (event.type === "SessionCreated" || event.type === "SessionUpdated") this.listChanged("sessions");
    for (const connection of this.connections) {
      if (connection.activity && connection.lists.has("sessions") && ["TurnStarted", "TurnEnded", "ItemAdded", "ItemUpdated"].includes(event.type)) {
        const notices = event.type === "TurnEnded" && event.status !== "cancelled" ? [{ seq: event.seq }]
          : (event.type === "ItemAdded" || event.type === "ItemUpdated") && waiting(event.item)
            && !waiting(itemsOf(s.log.slice(0, -1)).find(item => item.id === event.item.id)) ? [{ seq: event.seq, itemId: event.item.id }] : [];
        this.deliver(connection, { type: "ActivityUpdated", activity: this.activityOf(sessionId),
          ...(this.options.features?.sessionOverview && notices.length && { notices }) });
      }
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
      ...(session.remote ? { peerId: session.remote.peerId } : {}),
      nativeSessionId: this.id("native"),
      status: "running",
    };
  }

  /** 出站目录，带上在这台电脑上改过的开关。 */
  private remoteRuntimes(): RemoteRuntime[] {
    return (this.options.remoteRuntimes ?? []).map((item) => ({
      ...item, remoteExecutionEnabled: this.remoteExecution.get(`${item.peerId}\n${item.runtime.id}`) ?? item.remoteExecutionEnabled,
    }));
  }

  /** 远端目标须在出站目录里，对方给完全档，该 Runtime 须支持并开启远程执行。opening 为 true 时是正要开启。 */
  private checkRemote(runtimeId: string, remote: RemoteTarget, opening = false): void {
    if (!this.options.features?.remoteRun) throw commandError("PeerUnsupported", "daemon 不支持远端 Run");
    const target = this.remoteRuntimes().find((item) => item.peerId === remote.peerId && item.runtime.id === runtimeId);
    if (!target) throw commandError("RemoteRuntimeUnavailable", "Unknown remote Runtime");
    if (target.access === "read-only") throw commandError("RemoteReadOnly", "Read-only peer");
    if (target.access !== "full") throw commandError("RemoteFullAccessRequired", "Remote execution requires full access");
    if (!target.remoteExecution) throw commandError("RemoteRuntimeUnavailable", "Remote execution unavailable");
    if (!opening && !target.remoteExecutionEnabled) throw commandError("RemoteExecutionDisabled", "Remote execution is disabled for this Runtime");
  }

  /** 普通对话交接到新对话，原对话留下去向。Domo 和话题留在原对话换 Agent。 */
  handoff(command: Handoff): Session {
    const { sessionId, toRuntimeId, remote, config = {} } = command;
    const s = this.must(sessionId);
    if (s.session.readOnly) throw commandError("ReadOnlySession", "只读会话不能交接");
    if (s.activeTurn) throw commandError("SessionBusy", "会话正在运行，等这一轮结束再交接");
    if (remote) this.checkRemote(toRuntimeId, remote);
    else this.runtime(toRuntimeId);
    const { runtimeId, remote: from, topicOf, projectId, plugins, canDelegate } = s.session;
    if (runtimeId === toRuntimeId && from?.peerId === remote?.peerId) {
      throw commandError("InvalidHandoffTarget", "目标与当前 Runtime 相同");
    }
    if (topicOf || this.coordinates(plugins)) {
      this.switchRuntime(sessionId, toRuntimeId, remote);
      if (command.config) this.update(sessionId, { ...s.session, config });
      if (itemsOf(s.log).some(({ type }) => type === "userMessage" || type === "agentMessage")) this.append(sessionId, { type: "ItemAdded", item: this.refreshItem() });
      return s.session;
    }
    const { type: _, ...preview } = this.previewHandoff(sessionId);
    const { id } = this.createSession(projectId, toRuntimeId, { config, canDelegate, ...(plugins && { plugins }), ...(remote && { remote }) }, s.delegationTools);
    this.startRun(id);
    this.append(id, { type: "ItemAdded", item: { type: "handoff", id: this.id("handoff"), status: "completed", ...preview } });
    for (const item of itemsOf(s.log)) {
      if (item.type === "delegation" && ["pending", "running"].includes(item.status)) this.append(sessionId, { type: "ItemUpdated", item: { ...item, takenOverBy: id } });
    }
    this.append(sessionId, { type: "ItemAdded", item: { type: "handoffTo", id: this.id("handoff"), status: "completed", toSessionId: id } });
    return this.must(id).session;
  }

  private previewHandoff(fromSessionId: string): HandoffPreview {
    this.must(fromSessionId);
    return { type: "HandoffPreview", fromSessionId, sections: handedOff, estimatedTokens: totalTokens(handedOff) };
  }

  /** 结束当前 Run，在同一个对话里换到目标 Runtime 开新 Run。 */
  switchRuntime(sessionId: string, runtimeId: string, remote?: RemoteTarget): void {
    const s = this.must(sessionId);
    const { remote: _, ...rest } = s.session;
    if (s.run?.status === "running") this.append(sessionId, { type: "RunEnded", runId: s.run.id, status: "completed" });
    this.update(sessionId, { ...rest, runtimeId, ...(remote && { remote }) });
    this.append(sessionId, { type: "RunStarted", run: this.newRun(s.session) });
  }

  /** 总管换到全新的原生会话，留下一条整理记录。 */
  refreshContext(sessionId: string): CommandResult {
    const s = this.must(sessionId);
    if (!this.coordinates(s.session.plugins)) throw commandError("Forbidden", "Only Domo sessions can refresh context");
    if (s.activeTurn || s.waiters.size > 0) throw commandError("SessionBusy", "Session is busy");
    if (s.run?.status === "running") this.append(sessionId, { type: "RunEnded", runId: s.run.id, status: "completed" });
    this.append(sessionId, { type: "RunStarted", run: this.newRun(s.session) });
    this.append(sessionId, { type: "ItemAdded", item: this.refreshItem() });
    return { type: "Ok" };
  }

  private contextStatus(sessionId: string): CommandResult {
    const s = this.must(sessionId);
    const usage = s.log.findLast((event) => event.type === "UsageUpdated");
    const current = usage?.runId === s.run?.id ? usage : undefined;
    const { contextUsedTokens: used, contextLimitTokens: limit } = current ?? {};
    const canRefresh = this.coordinates(s.session.plugins);
    return {
      type: "ContextStatus", sessionId, canRefresh, autoRefresh: false,
      suggestRefresh: canRefresh && used !== undefined && !!limit && used / limit >= 0.8,
      ...(used !== undefined && { usedTokens: used }), ...(limit !== undefined && { limitTokens: limit }),
    };
  }

  /** 活动摘要。只有总管带短文字：要用户决定什么、出错原因、正在做什么或最近一条回复。 */
  private activityOf(sessionId: string): ActivitySummary {
    const { session, log } = this.must(sessionId);
    const items = itemsOf(log);
    const pending = items.filter(waiting);
    const { status, reason, id, runId } = (snapshotOf(sessionId, log).entities.findLast((entity) => entity.type === "Turn") ?? {}) as Partial<Turn & { reason: string }>;
    const reply = (item: SessionItem) => item.type === "agentMessage" && item.text ? item.text : undefined;
    const tool = (item: SessionItem) => item.type === "tool" ? item.command ?? item.title : undefined;
    const last = (list: SessionItem[], pick: typeof reply) => list.map(pick).findLast((text) => text);
    const text = () => {
      const [first] = pending;
      if (first?.type === "approval") return items.map((item) => item.id === first.parentItemId ? tool(item) : undefined).find(Boolean) ?? first.prompt;
      if (first?.type === "question") return first.prompt;
      if (first?.type === "questionBatch") return first.questions[0].title;
      if (status === "failed") return reason;
      const current = items.filter((item) => item.turnId === id);
      return status === "running" ? last(current, reply) ?? last(current, tool) : last(items, reply);
    };
    const domo = this.coordinates(session.plugins);
    const line = domo ? [...replyTitles(text() ?? "").replace(/[`*\s]+/g, " ").trim()] : [];
    const lastUserMessageAt = domo ? items.findLast(item => item.type === "userMessage" && !item.origin && !item.replyFrom)?.startedAt : undefined;
    return {
      sessionId, waitingCount: pending.length, updatedAt: session.updatedAt, ...(status && { status }),
      ...(lastUserMessageAt !== undefined && { lastUserMessageAt }),
      ...(status && status !== "running" && runId !== session.importedRunId && { endedSeq: log.findLast(event => event.type === "TurnEnded")?.seq }),
      ...(line.length > 0 && { text: line.length > 120 ? line.slice(0, 119).join("") + "…" : line.join("") }),
    };
  }

  /** 设置头像，图片按内容给出 ID。null 恢复默认。 */
  setAvatar(sessionId: string, avatar: AvatarUpdate | null): Session {
    const { session } = this.must(sessionId);
    const { avatar: _, ...settings } = session.superAgentSettings ?? {};
    const saved = this.storeImage(sessionId, avatar);
    return this.update(sessionId, { ...session, superAgentSettings: saved ? { ...settings, avatar: saved } : settings });
  }

  /** 会话和项目的图片都存在这里，按各自的 ID 取。不合格时原来的不变。 */
  private storeImage<T extends { type: string }>(owner: string, avatar: T | { type: "image"; data: string } | null): Exclude<T, { type: "image" }> | { type: "image"; id: string } | undefined {
    if (!avatar || !("data" in avatar)) {
      this.avatars.delete(owner);
      return (avatar as Exclude<T, { type: "image" }> | null) ?? undefined;
    }
    const data = avatar.data as string;
    const bytes = decodeBytes(data);
    const mimeType = imageType(bytes);
    if (!mimeType || mimeType === "image/gif" || bytes.length > MAX_AVATAR) throw commandError("InvalidArguments", "Avatar must be a PNG, JPEG or WebP image up to 64 KB");
    const id = digestOf(data).slice("sha256:".length);
    this.avatars.set(owner, { type: "AvatarData", id, mimeType: mimeType as AvatarData["mimeType"], data });
    return { type: "image", id };
  }

  updateProject(change: Omit<UpdateProject, "type">): Project {
    const at = this.projects.findIndex((project) => project.id === change.projectId);
    const project = this.projects[at]!;
    const { group, icon, avatar, color, pluginIds } = change;
    if (change.expectedAvatarId && (project.avatar?.type !== "image" || project.avatar.id !== change.expectedAvatarId)) {
      throw commandError("ProjectAvatarChanged", "Project image has changed");
    }
    // 旧版本不认识这两项，回答成功但不保存。
    const look: Partial<Project> = {};
    if (this.options.features?.projectAvatars) {
      if (icon && avatar) throw commandError("InvalidArguments", "Set either icon or avatar");
      if (avatar !== undefined || icon) look.avatar = this.storeImage<ProjectAvatarUpdate>(project.id, avatar ?? null);
      if (avatar) look.icon = undefined;
      if (color !== undefined) look.color = color ?? undefined;
    }
    if (this.options.features?.projectSetup) {
      if (change.avatarShape) look.avatarShape = change.avatarShape;
      if (this.options.features?.avatarNoBackground && change.avatarNoBackground !== undefined) {
        look.avatarNoBackground = change.avatarNoBackground || undefined;
      }
      if (change.letterColor !== undefined) look.letterColor = change.letterColor ?? undefined;
      if (change.imageBackground !== undefined || icon || avatar !== undefined || change.avatarSource) {
        look.imageBackground = change.imageBackground ?? undefined;
      }
    }
    if (icon || avatar) look.avatarSource = undefined;
    if (change.avatarSource) {
      look.avatarSource = change.avatarSource;
      look.avatar = undefined;
      const source = change.avatarSource === "auto" ?
        project.path.endsWith("/tenon") ? "stack-electron" : project.path.endsWith("/website") ? "stack-nextjs" : undefined : change.avatarSource;
      look.icon = source?.startsWith("stack-") ? { type: "builtin", name: source } : undefined;
      this.avatars.delete(project.id);
    }
    this.projects[at] = { ...display(project, project.path.split("/").pop()!, change), ...look, ...(pluginIds && { pluginIds: pluginIds.length ? pluginIds : undefined }), ...(group === undefined ? {} : { group: group ? this.projects.find((item) => item.group?.id === group.id)?.group ?? { ...group, updatedAt: Date.now() } : undefined }) };
    this.listChanged("projects");
    return this.projects[at];
  }

  /** 会话属性变化：用完整实体写 SessionUpdated，省略的可选字段随之清除。 */
  update(sessionId: string, session: Session): Session {
    this.append(sessionId, { type: "SessionUpdated", session });
    return session;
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
      connection.unifiedWorkbench = !!message.features?.unifiedWorkbench && !!this.options.features?.unifiedWorkbench && this.options.relayTier !== "ordinary";
      connection.activity = !!message.features?.sessionActivity && !!this.options.features?.sessionActivity;
      connection.deletion = !!message.features?.sessionDeletion && !!this.options.features?.sessionDeletion;
      this.deliver(connection, {
        type: "Welcome",
        versions: PROTOCOL_VERSIONS,
        version: PROTOCOL_VERSIONS.max,
        relayTier: this.options.relayTier,
        ...(this.device ? { device: this.device } : {}),
        ...(this.options.daemon ? { daemon: this.options.daemon } : {}),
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
    const receipt = this.receipts.get(requestId);
    if (receipt) return this.deliver(connection, { type: "Response", requestId, result: receipt });
    try {
      const result = this.handle(connection, message.command);
      if (["SendTurn", "SteerTurn", "OpenTopic", "Handoff", "ImportSession", "CreateDirectory"].includes(message.command.type) ||
        message.command.type === "CreateSession" && message.command.worktree) this.receipts.set(requestId, result as CommandResult);
      if (result instanceof Promise) {
        result.then((value) => this.deliver(connection, { type: "Response", requestId, result: value }), fail);
      } else this.deliver(connection, { type: "Response", requestId, result });
    } catch (error) {
      fail(error);
    }
  }

  /** 用户的一句话对提问卡的影响：带回答的记成已回答，没带的跳过等待中的卡。返回发给 Agent 的全文。 */
  private takeAnswers(sessionId: string, text: string, answers?: QuestionBatchAnswers, skipQuestions?: string[]): { text: string; answersTo?: UserMessageItem["answersTo"] } {
    const items = itemsOf(this.must(sessionId).log);
    const cards = items.filter((item) => item.type === "questionBatch");
    if (!answers) {
      const open = cards.find((item) => item.status === "pending");
      if (open && (!skipQuestions || skipQuestions.includes(open.id))) {
        this.append(sessionId, { type: "ItemUpdated", item: { ...open, status: "skipped" } });
      }
      for (const item of items) {
        if (item.type === "question" && item.status === "pending" && item.canSkip && !item.submission && skipQuestions?.includes(item.id)) {
          this.answer({ type: "SkipQuestion", sessionId, questionId: item.id });
        }
      }
      return { text };
    }
    const card = cards.find((item) => item.id === answers.itemId);
    if (!card) throw commandError("NotFound", "Unknown question batch");
    if (card.status !== "pending") throw commandError("NotPending", "Question batch already settled");
    const { results } = answers;
    if (!isValidBatchResults(card.questions, results)) throw commandError("InvalidArguments", "Answers do not match the questions");
    this.append(sessionId, { type: "ItemUpdated", item: { ...card, status: "answered", results } });
    const lines = card.questions.flatMap(({ question, options }, index) => {
      const { option, text: own } = results[index]!;
      return [`Q: ${question}`, `A: ${option === undefined ? own ?? "(no answer)" : options[option]!.label}`];
    });
    return { text: [lines.join("\n"), ...(text ? [text] : [])].join("\n\n"), answersTo: { itemId: card.id, ...(text && { text }) } };
  }

  /** 核对回答后原子写入 answered，密文问题不记录答案。 */
  private answer(command: Reply): CommandResult {
    const s = this.must(command.sessionId);
    const id = command.type === "DecideApproval" ? command.approvalId : command.questionId;
    const item = itemsOf(s.log).find((entry) => entry.id === id);
    if (command.type === "SkipQuestion") {
      if (item?.status !== "pending") throw commandError("NotPending", "Question already settled");
      if (item.type === "questionBatch") this.append(command.sessionId, { type: "ItemUpdated", item: { ...item, status: "skipped" } });
      else if (item.type === "question" && item.canSkip && !item.submission && !item.secret && !item.elicitation) {
        this.append(command.sessionId, { type: "ItemUpdated", item: { ...item, status: "expired", skipped: true } });
      } else throw commandError("InvalidAnswer", "Cannot skip this request");
    } else if (!item || (item.type !== "approval" && item.type !== "question") || !canRespondToItem(item, command)) {
      throw new Error("请求不存在、已处理或回答无效");
    }
    if (item.type === "approval" && command.type === "DecideApproval") {
      // 人先作答时上级会话的判断作废，判断中标记随之清除。
      const { reviewingSession: _, ...rest } = item;
      this.append(command.sessionId, {
        type: "ItemUpdated", item: { ...rest, status: "answered", decision: command.decision, decidedBy: "user", endedAt: Date.now() },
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

  private file(id: string) {
    const file = this.files.get(id);
    if (!file?.attachment) throw commandError("AttachmentNotFound", `Unknown or incomplete attachment: ${id}`);
    return { bytes: file.bytes, attachment: file.attachment };
  }

  private attached(session: Session, ids?: string[]): UserMessageItem["attachments"] {
    if (!ids?.length) return;
    const [first, ...rest] = ids;
    return [this.file(first!).attachment, ...rest.map((id) => this.file(id).attachment)];
  }

  /** 从新到旧找用户和 Agent 说过的话。条数限制和 daemon 一样：不指定对话时每个对话最多 3 条。 */
  private searchMessages({ query, limit, sessionId: target }: SearchMessages): MessageMatches {
    const word = query.trim().toLowerCase();
    const perSession = target ? limit : Math.min(3, Math.ceil(limit / 2));
    const result: MessageMatches = { type: "MessageMatches", matches: [], hasMore: false };
    const more = new Set<string>();
    const sessions = [...this.sessions.values()].filter(({ session }) => !target || session.id === target)
      .toSorted((a, b) => (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0));
    for (const { session, log } of sessions) {
      let count = 0;
      for (const item of itemsOf(log).toReversed()) {
        const text = item.type === "agentMessage" ? item.text
          : item.type === "userMessage" && !item.origin ? item.answersTo ? item.answersTo.text ?? "" : item.text
          : item.type === "questionBatch" ? (item.results ?? []).flatMap(({ option, text: own }, index) => (option === undefined ? own ?? [] : item.questions[index]!.options[option]!.label)).join("\n")
          : "";
        const at = text.toLowerCase().indexOf(word);
        if (at < 0) continue;
        if (count === perSession || result.matches.length === limit) {
          result.hasMore = true;
          if (count && !target) more.add(session.id);
          break;
        }
        count++;
        const start = Math.max(0, at - 48);
        result.matches.push({
          sessionId: session.id, itemId: item.id, role: item.type === "agentMessage" ? "assistant" : "user", startedAt: item.startedAt,
          snippet: text.slice(start, at + word.length + 48), matchStart: at - start, matchEnd: at - start + word.length,
          ...(this.hidden(session) && { archived: true, projectId: session.projectId, title: session.title }),
        });
      }
    }
    if (more.size) result.moreSessionIds = [...more];
    return result;
  }

  private handle(connection: Connection, command: Command): CommandResult | Promise<CommandResult> {
    const custom = this.options.commands?.[command.type] as Handler<typeof command.type> | undefined;
    if (custom) return custom(command as never);
    switch (command.type) {
      case "SetLanEnabled":
        this.lanEnabled = command.enabled;
        return { type: "LanStatus", enabled: this.lanEnabled, port: 43127 };
      case "GetLanStatus":
        return { type: "LanStatus", enabled: this.lanEnabled, port: 43127 };
      case "ExportRelayKey":
        if (!this.relay.url || !this.relayToken) throw commandError("RelayTokenRequired", "No key");
        return { type: "RelayKeyBackup", url: this.relay.url, accessToken: this.relayToken };
      case "CreatePairingOffer":
        if (command.crossNetwork && !this.relay.enabled) {
          this.relayToken = "k".repeat(32);
          this.relay = { type: "RelayStatus", enabled: true, url: "wss://relay.tenon.fans", full: true, tier: "full", state: "online" };
        } else if (command.crossNetwork === false) this.lanEnabled = true;
        if (!this.lanEnabled && !this.relay.enabled) throw commandError("LanDisabled", "LAN and relay disabled");
        return {
          type: "PairingOfferResult", expiresAt: Date.now() + 300_000,
          link: "tenon://pair?v=1&id=demo&pk=NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc&secret=AAECAwQFBgcICQoLDA0ODw"
            + (this.lanEnabled ? "&addr=127.0.0.1%3A43127" : "")
            + (this.relay.enabled && command.crossNetwork !== false ? `&relay=${encodeURIComponent(this.relay.url!)}&route=rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq` : ""),
        };
      case "GetDirectAssist":
      case "SetDirectAssist":
        if (command.type === "SetDirectAssist") this.directAssist = command.enabled;
        return { type: "DirectAssistStatus", enabled: this.directAssist, state: this.directAssist ? "waiting" : undefined };
      case "GetRelayStatus":
        return this.relay;
      case "SetRelay": {
        const { enabled, url = this.relay.url } = command;
        const accessToken = command.autoIssue || command.claimCode ? "k".repeat(32) : command.accessToken;
        const full = command.autoIssue || command.claimCode ? true : command.full ?? this.relay.full;
        if (!url) throw commandError("RelayNotConfigured", "Relay not configured");
        if (!/^wss?:\/\/[^/]+$/.test(url) || (accessToken !== undefined && accessToken.length < 32)) throw commandError("InvalidArguments", "Invalid relay address or token");
        if (full !== false && accessToken === undefined && (url !== this.relay.url || !this.relayToken)) throw commandError("RelayTokenRequired", "Relay token required");
        this.relayToken = full === false ? "" : accessToken ?? this.relayToken;
        const connecting: RelayStatus = { type: "RelayStatus", enabled, url, full, ...(enabled && { state: "connecting" as const }) };
        this.relay = connecting;
        // 令牌以 wrong 开头时停下，用来演示令牌错误。
        if (enabled) setTimeout(() => {
          if (this.relay !== connecting) return;
          this.relay = full !== undefined ? { ...connecting, state: "online",
            tier: full && !this.relayToken.startsWith("wrong") ? "full" : "ordinary",
            keyStatus: full ? this.relayToken.startsWith("wrong") ? "invalid" : "valid" : undefined }
            : this.relayToken.startsWith("wrong") ? { ...connecting, state: "stopped", reason: "unauthorized" } : { ...connecting, state: "online" };
        }, 800);
        return connecting;
      }
      case "ListTrustedClients":
        return { type: "ListTrustedClientsResult", clients: this.trustedClients };
      case "RevokeTrustedClient":
        if (!this.trustedClients.some((item) => item.clientId === command.clientId)) throw commandError("UnknownClient", "Unknown client");
        this.trustedClients = this.trustedClients.filter((item) => item.clientId !== command.clientId);
        return { type: "Ok" };
      case "PreviewProject": {
        const { path } = command;
        const project = this.projects.find(item => item.path === path);
        const stacks = path.endsWith("/tenon") ? ["electron", "flutter", "typescript", "nodejs"] : path.endsWith("/website") ? ["nextjs", "react"] : [];
        return { type: "ProjectPreview", existing: !!project,
          project: project ?? { type: "Project", id: path, path, name: path.split("/").pop() || path, deviceId: this.options.device?.id ?? "dev-local" },
          candidates: stacks.map(id => ({ source: "stack-" + id, icon: { type: "builtin", name: "stack-" + id } })) };
      }
      case "CreateDirectory":
      case "ListDirectory": {
        const home = "/Users/demo";
        const path = command.type === "CreateDirectory" ? command.parent.replace(/\/$/, "") + "/" + command.name : command.path ?? home;
        const folders = ["/", "/Users", home, home + "/Developer", home + "/Documents", home + "/Developer/tenon", home + "/Developer/tenon-ui", home + "/Developer/website", ...this.createdFolders];
        if (command.type === "CreateDirectory") {
          if (folders.includes(path)) throw commandError("AlreadyExists", "Directory already exists");
          if (!command.name.trim() || /[\\/]/.test(command.name)) throw commandError("InvalidArguments", "Invalid folder name");
          folders.push(path);
          this.createdFolders.push(path);
        }
        if (!folders.includes(path)) throw commandError("NotFound", "Directory not found");
        const parentPath = (dir: string) => dir.slice(0, dir.lastIndexOf("/")) || "/";
        const directories = folders.filter((dir) => dir !== "/" && parentPath(dir) === path).map((dir) => ({
          name: dir.slice(dir.lastIndexOf("/") + 1), path: dir, isGitRepository: dir.startsWith(home + "/Developer/"),
        }));
        return { type: "ListDirectoryResult", home, path, ...(path === "/" ? {} : { parent: parentPath(path) }), directories };
      }
      case "GetAssistSettings":
        return this.assistSettings;
      case "SetAssistSettings":
        this.assistSettings = { ...this.assistSettings, ...command, type: "AssistSettings" };
        return this.assistSettings;
      case "ListUsageRequests": {
        const { sessionId, cursor, limit = 100 } = command;
        const all = this.must(sessionId!).requests;
        const end = cursor === undefined ? all.length : Number(cursor);
        const from = Math.max(0, end - limit);
        return { type: "UsageRequestPage", requests: all.slice(from, end).toReversed(), ...(from > 0 && { nextCursor: String(from) }) };
      }
      case "GetContextStatus":
        return this.contextStatus(command.sessionId);
      case "RefreshContext":
        return this.refreshContext(command.sessionId);
      case "SetContextSettings":
        this.autoRefreshPercent = command.autoRefreshPercent;
        return { type: "ContextSettings", autoRefreshPercent: this.autoRefreshPercent };
      case "GetContextSettings":
        return { type: "ContextSettings", autoRefreshPercent: this.autoRefreshPercent };
      case "GetInstructionSettings":
      case "SetInstructionSettings":
        if (command.type === "SetInstructionSettings") {
          this.baseInstructions = command.base ?? this.baseInstructions;
          this.questionCards = command.questionCards ?? this.questionCards;
        }
        return { type: "InstructionSettings", base: this.baseInstructions,
          ...(this.options.features?.questionCards && { questionCards: this.questionCards }) };
      case "GetProxySettings":
        return { type: "ProxySettings", system: this.systemProxy };
      case "SetProxySettings":
        this.systemProxy = command.system;
        return { type: "ProxySettings", system: this.systemProxy };
      case "ListPartners":
        return { type: "PartnerList", partners: this.partners };
      case "SetFavoriteModels":
        return this.setRuntime({ ...this.runtime(command.runtimeId), favoriteModelIds: command.modelIds });
      case "SavePartner": {
        const { partner } = command;
        if (this.partners.some(({ id, name }) => id !== partner.id && name.toLowerCase() === partner.name.toLowerCase())) {
          throw commandError("PartnerNameTaken", "Another partner already uses this name");
        }
        return this.setPartners(this.partners.some(({ id }) => id === partner.id)
          ? this.partners.map((item) => item.id === partner.id ? partner : item) : [...this.partners, partner]);
      }
      case "RemovePartner":
        if (!this.partners.some(({ id }) => id === command.partnerId)) throw commandError("NotFound", "Unknown partner");
        return this.setPartners(this.partners.filter(({ id }) => id !== command.partnerId));
      case "SuggestInput": {
        const { session, log, activeTurn } = this.must(command.sessionId);
        const last = log.findLast((event) => event.type === "TurnEnded");
        const start = log.findLast((event) => event.type === "TurnStarted");
        if (session.readOnly || session.delegatedFrom || activeTurn || start?.turn.origin ||
            last?.status !== "completed" || last.turnId !== command.turnId || this.assistSettings.suggestion?.mode === "off") {
          return { type: "InputSuggestion" };
        }
        return { type: "InputSuggestion", text: "跑一下测试，确认改动生效" };
      }
      case "ListProjects":
        if (command.subscribe !== undefined) connection.lists[command.subscribe ? "add" : "delete"]("projects");
        return { type: "ListProjectsResult", projects: [...this.projects] };
      case "ListRuntimes":
        if (command.subscribe !== undefined) connection.runtimes = command.subscribe;
        return { type: "ListRuntimesResult", runtimes: [...this.runtimes] };
      case "AddProject": {
        const path = command.path.replace(/\/+$/, "") || "/";
        const existing = this.projects.find(item => item.path === path);
        if (existing) return existing;
        const restored = this.removed.findIndex((project) => project.path === path);
        if (restored >= 0) this.listChanged("sessions");
        const item = this.addProject(restored >= 0 ? this.removed.splice(restored, 1)[0]! : {
          type: "Project", id: this.id("project"), deviceId: this.options.device?.id ?? "dev-local",
          name: path.split("/").pop() || path, path,
          ...(path.startsWith("/Users/demo/Developer/") && { repository: { id: path, root: path, branch: "main", worktree: false } }),
        });
        if (!command.settings) return item;
        const auto = restored < 0 && !command.settings.icon && !command.settings.avatar;
        return this.updateProject({ projectId: item.id, ...(auto && { avatarSource: "auto" }), ...command.settings });
      }
      case "UpdateDevice": {
        const device = display(this.device!, this.options.device!.name, command);
        this.device = device;
        for (const other of this.connections) if (other !== connection) this.deliver(other, { type: "DeviceUpdated", device });
        return device;
      }
      case "UpdateProject":
        return this.updateProject(command);
      case "UpdateGroup": {
        const { list, groupId, name } = command;
        if (list === "projects") {
          this.projects = this.projects.map((project) => project.group?.id === groupId ? { ...project, group: name ? { id: groupId, name, updatedAt: Date.now() } : undefined } : project);
          this.listChanged("projects");
        } else for (const session of this.groupMembers(groupId)) this.update(session.id, { ...session, group: name ? { id: groupId, name, updatedAt: Date.now() } : undefined });
        return { type: "Ok" };
      }
      case "RemoveProject":
        return this.removeProject(command.projectId);
      case "SearchFiles": {
        const query = command.query.toLowerCase();
        return { type: "FileMatches", paths: (this.options.files ?? []).filter((path) => path.toLowerCase().includes(query)).slice(0, command.limit) };
      }
      case "SearchMessages":
        return this.searchMessages(command);
      case "UpdateSession":
        return this.updateSession(command);
      case "DeleteSession":
        return this.deleteSession(command.sessionId);
      case "ListSessions": {
        if (command.subscribe !== undefined) connection.lists[command.subscribe ? "add" : "delete"]("sessions");
        const sessions = [...this.sessions.values()]
          .map((s) => s.session)
          .filter((s) => !command.projectId || s.projectId === command.projectId)
          .filter((s) => command.includeArchived || !this.hidden(s))
          .reverse();
        return { type: "ListSessionsResult", sessions, ...(connection.activity && { activities: sessions.map(({ id }) => this.activityOf(id)) }) };
      }
      case "ListImportableSessions":
      case "ImportSession": {
        const project = this.projects.find(({ id }) => id === command.projectId);
        if (!project || project.kind === "scratch") throw commandError("NotFound", "Unknown project");
        const candidates = (this.options.importable ?? []).flatMap((row) => {
          const target = this.projects.find((p) => p.path === row.cwd);
          if (!target || !sameFolder(project, target)) return [];
          const runId = `import:${row.runtimeId}:${row.nativeSessionId}`;
          const prior = [...this.sessions.values()].find((s) => s.session.importedRunId === runId);
          return prior && !prior.session.archived ? [] : [{ row, target, runId, prior }];
        });
        if (command.type === "ListImportableSessions") {
          return { type: "ListImportableSessionsResult", sessions: candidates.map(({ row }) => row), failedRuntimeIds: [] };
        }
        const { runtimeId, nativeSessionId } = command;
        const entry = candidates.find(({ row }) => row.runtimeId === runtimeId && row.nativeSessionId === nativeSessionId);
        if (!entry) throw commandError("NotFound", "External session not found");
        const { row, target, runId, prior } = entry;
        if (prior) {
          this.unarchive(prior.session.id);
          return prior.session;
        }
        const { title, updatedAt, cwd, branch, worktree } = row;
        const session = this.createSession(target.id, runtimeId, {
          title, updatedAt, importedRunId: runId, canDelegate: false, workspace: { path: cwd, branch, worktree },
        });
        const sessionId = session.id;
        this.append(sessionId, { type: "RunStarted", run: { type: "Run", id: runId, sessionId, runtimeId, nativeSessionId, status: "running" } });
        const { turn } = this.startTurn(sessionId, title, undefined, false);
        this.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: this.id("msg"), turnId: turn.id, status: "completed", text: "改好了，相关测试都通过了。" } });
        this.endTurn(sessionId, turn.id, "completed");
        this.append(sessionId, { type: "RunEnded", runId, status: "completed" });
        return session;
      }
      case "ListWorktreeBranches": {
        const current = this.projects.find(p => p.id === command.projectId)?.repository?.branch;
        return { type: "ListWorktreeBranchesResult", current, branches: [...new Set([...(current ? [current] : []), "main", "feat/ui"])] };
      }
      case "CreateSession": {
        if (command.remote) this.checkRemote(command.runtimeId, command.remote);
        const agent = this.coordinates(command.plugins);
        if (agent && command.projectId) throw commandError("InvalidArguments", "Domo 使用自己的目录，不能指定项目");
        const projectId = command.projectId ?? this.scratch(agent ? "agents" : "scratch");
        const session = this.createSession(projectId, command.runtimeId, {
          ...(command.worktree && { workspace: {
            path: "/worktrees/" + crypto.randomUUID(), worktree: true, branch: command.worktree.branchName,
          } }),
          canDelegate: command.canDelegate ?? true,
          ...(command.unattended ? { unattended: true } : {}),
          ...(command.title ? { title: command.title, titleSource: "user" as const } : {}),
          ...(command.plugins ? { plugins: this.managed(projectId, command.plugins) } : {}),
          ...(command.remote ? { remote: command.remote } : {}),
          config: command.config ?? {},
        }, command.delegationTools ?? true);
        setTimeout(() => this.startRun(session.id), this.options.runStartDelayMs ?? 0);
        return session;
      }
      case "ForkSession":
        return this.fork(command);
      case "OpenTopic":
        return this.openTopic(command);
      case "Handoff":
        return this.handoff(command);
      case "PreviewHandoff":
        return this.previewHandoff(command.sessionId);
      case "ListRemoteRuntimes":
        if (!this.options.features?.remoteRun) throw commandError("PeerUnsupported", "daemon 不支持远端 Run");
        return { type: "RemoteRuntimes", runtimes: this.remoteRuntimes() };
      case "SetRemoteExecution": {
        const { peerId, runtimeId, enabled } = command;
        if (enabled) this.checkRemote(runtimeId, { peerId }, true);
        this.remoteExecution.set(`${peerId}\n${runtimeId}`, enabled);
        return { type: "RemoteExecution", peerId, runtimeId, enabled };
      }
      // 场景没有登记其他电脑。
      case "ListRemoteProjects":
        return { type: "RemoteProjects", computers: [] };
      case "SetUnattended": {
        const s = this.must(command.sessionId);
        if (s.session.readOnly) throw commandError("ReadOnlySession", "只读会话跟随所属会话");
        if ((s.session.unattended ?? false) !== command.enabled) {
          const { unattended: _, ...rest } = s.session;
          this.update(command.sessionId, { ...rest, ...(command.enabled ? { unattended: true } : {}) });
          this.append(command.sessionId, { type: "UnattendedChanged", enabled: command.enabled });
          if (command.enabled) this.settleUnattended(command.sessionId);
        }
        return s.session;
      }
      case "GetSessionInjections": {
        const reply = this.injections(command.sessionId);
        if (command.includeContext) {
          const runtimeId = this.must(command.sessionId).session.runtimeId;
          if (runtimeId === "rt-codex") reply.contextDetails = { definitions: [
            { name: "skills", items: [{ name: "review", tokens: 230 }, { name: "design", tokens: 140 }] },
            { name: "mcp", items: [{ name: "workspace", tokens: 2100 }, { name: "tenon", tokens: 1080 }] },
          ] };
          if (runtimeId === "rt-claude") reply.contextDetails = { usedTokens: 73_600, categories: [
            { name: "Memory files", items: [{ name: "CLAUDE.md", tokens: 3000 }, { name: "~/.claude/CLAUDE.md", tokens: 1900 }] },
          ] };
        }
        return reply;
      }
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
        return { type: "GlobalDelegationTools", enabled: this.globalDelegationTools, requireApproval: this.requireApproval };
      case "SetGlobalDelegationTools":
        this.globalDelegationTools = command.enabled;
        this.requireApproval = command.requireApproval ?? this.requireApproval;
        return { type: "GlobalDelegationTools", enabled: command.enabled, requireApproval: this.requireApproval };
      case "SetSuperAgentSettings": {
        if (!this.coordinates(this.must(command.sessionId).session.plugins)) throw commandError("Forbidden", "Only users can change settings on Domo sessions");
        if (command.avatar !== undefined) this.setAvatar(command.sessionId, command.avatar);
        const { session } = this.must(command.sessionId);
        const { superAgentSettings, ...rest } = session;
        const { agentApproval = superAgentSettings?.agentApproval, roleInstructions = superAgentSettings?.roleInstructions } = command;
        const avatar = superAgentSettings?.avatar;
        const settings = { ...(avatar && { avatar }), ...(agentApproval !== null && agentApproval !== undefined && { agentApproval }), ...(roleInstructions && { roleInstructions }) };
        return this.update(command.sessionId, { ...rest, ...(Object.keys(settings).length > 0 && { superAgentSettings: settings }) });
      }
      case "ReadAvatar": {
        const avatar = this.avatars.get(command.sessionId);
        if (!avatar) throw commandError("NotFound", "No uploaded avatar");
        return avatar;
      }
      case "ReadProjectAvatar": {
        const avatar = this.avatars.get(command.projectId);
        if (!avatar) throw commandError("NotFound", "No uploaded avatar");
        return avatar;
      }
      case "UploadAttachment": {
        const { attachmentId: id, offset, size, name } = command;
        const file = this.files.get(id) ?? { bytes: new Uint8Array(size), received: 0, attachment: undefined };
        const bytes = decodeBytes(command.data);
        if (offset > file.received || file.bytes.length !== size || offset + bytes.length > size) {
          throw commandError("InvalidArguments", "Unexpected attachment chunk");
        }
        if (offset === file.received) {
          file.bytes.set(bytes, offset);
          file.received += bytes.length;
        }
        if (file.received === size) file.attachment = {
          id, name: name.split(/[\\/]/).at(-1) || "attachment", size,
          mimeType: imageType(file.bytes) ?? (name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream"),
        };
        this.files.set(id, file);
        return { type: "AttachmentUpload", received: file.received, attachment: file.attachment };
      }
      case "FetchNote": {
        const { url } = command;
        const method = command.method ?? (/^https?:\/\/(x|twitter)\.com\//i.test(url) ? "firecrawl" : "local");
        return new Promise<NotePreview>((resolve, reject) => setTimeout(() => {
          const path = new URL(url).pathname;
          if (path.startsWith("/members") || path === "/login") return reject(commandError("NoteLoginRequired", "需要登录"));
          if (path === "/empty" && method === "local") return reject(commandError("NoteNoContent", "没有正文"));
          if (path === "/unreachable") return reject(commandError("NoteUnreachable", "打不开"));
          if (path === "/firecrawl" && command.method !== "local") return reject(commandError("FirecrawlNotConfigured", "Firecrawl 未设置"));
          resolve({ type: "NotePreview", method, ...demoArticle(url) });
        }, 450));
      }
      case "SaveNote":
      case "UpdateArtifact": {
        const { artifactId, markdown, title, projectId } = command;
        const old = this.artifacts.get(artifactId);
        if (command.type === "SaveNote" && old) return { type: "ArtifactPublished", artifact: artifactSummary(old) };
        if (command.type === "UpdateArtifact") {
          if (!old) throw commandError("NotFound", "产物不存在");
          if (markdown === undefined) {
            const next = { ...old, title: title ?? old.title, updatedAt: Date.now(),
              projectId: projectId === undefined ? old.projectId : projectId ?? undefined };
            this.setArtifact(artifactId, next);
            return { type: "ArtifactPublished", artifact: artifactSummary(next) };
          }
          if (command.expectedVersion !== old.latestVersion) throw commandError("ArtifactChanged", "已有新版本");
        }
        const artifact = this.publishNote(artifactId, { title, projectId, markdown: markdown!, url: command.type === "SaveNote" ? command.url : undefined });
        return { type: "ArtifactPublished", artifact: artifactSummary(artifact) };
      }
      case "GetTodo": {
        const todo = this.todos.get(command.todoId);
        if (!todo) throw commandError("NotFound", "待办不存在");
        return { type: "TodoResult", todo };
      }
      case "ImportTodo": {
        const { todo } = command;
        const previous = this.todos.get(todo.id);
        if (previous) return { type: "TodoResult", todo: previous };
        if (!this.projects.some(p => p.id === todo.projectId)) throw commandError("NotFound", "项目不存在");
        this.setTodo(todo.id, todo);
        return { type: "TodoResult", todo };
      }
      case "ListTodos": {
        const start = Number(command.cursor ?? 0);
        const end = start + 5;
        return { type: "TodoList", todos: [...this.todos.values()].slice(start, end),
          ...(end < this.todos.size && { nextCursor: String(end) }) };
      }
      case "CreateTodo": {
        const { todoId, title, description, projectId, quadrant, dueDate } = command;
        const existing = this.todos.get(todoId);
        if (existing) return { type: "TodoResult", todo: existing };
        const now = Date.now();
        const todo: TodoSummary = { id: todoId, title, artifact: command.artifactId ? this.linkedArtifact(command.artifactId) : undefined, description, projectId, quadrant, dueDate, status: "pending",
          sessions: [], createdAt: now, updatedAt: now };
        this.setTodo(todoId, todo);
        return { type: "TodoResult", todo };
      }
      case "UpdateTodo": {
        const old = this.todos.get(command.todoId);
        if (!old) throw commandError("NotFound", "待办不存在");
        const todo = { ...old, updatedAt: Date.now() };
        for (const key of ["description", "projectId", "dueDate"] as const) {
          if (command[key] !== undefined) todo[key] = command[key] ?? undefined;
        }
        if (command.title !== undefined) todo.title = command.title;
        if (command.artifactId !== undefined) todo.artifact = command.artifactId ? this.linkedArtifact(command.artifactId) : undefined;
        if (command.quadrant !== undefined) todo.quadrant = command.quadrant ?? undefined;
        if (command.status) {
          todo.status = command.status;
          todo.completedAt = todo.status === "completed" ? todo.updatedAt : undefined;
        }
        this.setTodo(todo.id, todo);
        return { type: "TodoResult", todo };
      }
      case "DeleteTodo":
        this.setTodo(command.todoId);
        return { type: "Ok" };
      case "UploadArtifactFile": {
        if (!connection.unifiedWorkbench || !this.plugins.get("workbench")?.enabled) throw commandError("Forbidden", "工作台未开启");
        const { artifactId, uploadId, path, offset, size, data } = command;
        const key = JSON.stringify([artifactId, uploadId]);
        const batch = connection.uploads.get(key) ?? new Map<string, { bytes: Uint8Array; received: number }>();
        const file = batch.get(path);
        const bytes = decodeBytes(data);
        if (offset !== (file?.received ?? 0) || file && (file.bytes.length !== size || file.received === size) ||
          size > 20 * 1024 * 1024 || offset + bytes.length > size || bytes.length > CHUNK) {
          throw commandError("InvalidArguments", "文件分段不完整");
        }
        const part = file ?? { bytes: new Uint8Array(size), received: 0 };
        part.bytes.set(bytes, offset);
        part.received += bytes.length;
        batch.set(path, part);
        connection.uploads.set(key, batch);
        return { type: "Ok" };
      }
      case "ImportArtifact": {
        if (!connection.unifiedWorkbench || !this.plugins.get("workbench")?.enabled) throw commandError("Forbidden", "工作台未开启");
        const { artifactId: id, uploadId, entry, title, url, projectId } = command;
        const key = JSON.stringify([id, uploadId]);
        const old = this.artifacts.get(id);
        const signature = JSON.stringify([uploadId, entry, title, url, projectId]);
        if (old) {
          if (this.imports.get(id) !== signature) throw commandError("ArtifactExists", "产物已存在");
          return { type: "ArtifactPublished", artifact: artifactSummary(old) };
        }
        const batch = connection.uploads.get(key);
        if (!batch?.has(entry) || [...batch.values()].some(f => f.received !== f.bytes.length)) {
          throw commandError("InvalidArguments", "Incomplete artifact upload or missing entry");
        }
        connection.uploads.delete(key);
        const createdAt = Date.now();
        const totalBytes = [...batch.values()].reduce((sum, f) => sum + f.received, 0);
        const version = { version: 1, entry, fileCount: batch.size, totalBytes, createdAt };
        const kind = entryKind(entry);
        const artifact: ArtifactDetail = { id, title, url, projectId, entry, kind, fileCount: batch.size, totalBytes,
          summary: kind === "note" ? new TextDecoder().decode(batch.get(entry)!.bytes).slice(0, 180) : undefined,
          createdAt, updatedAt: createdAt, sessions: [], latestVersion: 1, versions: [version] };
        for (const [path, part] of batch) this.artifactFiles.set([id, 1, path].join("/"), part.bytes);
        this.imports.set(id, signature);
        this.setArtifact(id, artifact);
        return { type: "ArtifactPublished", artifact: artifactSummary(artifact) };
      }
      case "ListArtifacts": {
        const artifacts = [...this.artifacts.values()].filter(a => (!command.projectId || command.projectId === a.projectId) &&
          (!command.sessionId || command.sessionId === a.sourceSessionId) && (!command.query || a.title.includes(command.query)));
        const start = Number(command.cursor ?? 0);
        const end = start + (command.limit ?? 3);
        const sorted = artifacts.filter(a => !command.kind || a.kind === command.kind).sort((a, b) => b.updatedAt - a.updatedAt);
        return { type: "ArtifactList", artifacts: sorted.slice(start, end).map(artifactSummary),
          ...(end < sorted.length && { nextCursor: String(end) }) };
      }
      case "GetArtifact": {
        const artifact = this.artifacts.get(command.artifactId);
        if (!artifact) throw commandError("NotFound", "产物不存在");
        if (!command.version) return { type: "ArtifactDetailResult", artifact };
        const prefix = [command.artifactId, command.version, ""].join("/");
        const [first, ...rest] = [...this.artifactFiles].flatMap(([key, bytes]) => key.startsWith(prefix)
          ? [{ path: key.slice(prefix.length), size: bytes.length, mimeType: artifactMime(key) }] : []);
        if (!first) throw commandError("NotFound", "版本不存在");
        return { type: "ArtifactDetailResult", artifact: { ...artifact, files: [first, ...rest] } };
      }
      case "DeleteArtifact":
        this.setArtifact(command.artifactId);
        return { type: "Ok" };
      case "ReadArtifactFile": {
        const { artifactId, artifactVersion, path, offset = 0 } = command;
        const key = [artifactId, artifactVersion, path].join("/");
        const bytes = artifactId && this.artifacts.has(artifactId) && this.artifactFiles.get(key);
        if (!bytes) throw commandError("NotFound", "文件不存在");
        return { type: "ArtifactFileData", version: digestOf(key), mimeType: artifactMime(path),
          size: bytes.length, offset, data: encodeBytes(bytes.subarray(offset, offset + CHUNK)) };
      }
      case "ReadAttachment": {
        const { bytes, attachment } = this.file(command.attachmentId);
        const offset = command.offset ?? 0;
        if (offset > bytes.length) throw commandError("InvalidArguments", "Offset exceeds attachment size");
        return { type: "AttachmentData", attachment, offset, data: encodeBytes(bytes.subarray(offset, offset + CHUNK)) };
      }
      case "SendTurn": {
        const s = this.must(command.sessionId);
        if (s.session.readOnly) throw new Error("只读会话不能发送消息");
        if (s.activeTurn) throw commandError("TurnBusy", "会话正在运行");
        const partners = this.mentioned(command.partners);
        const attachments = this.attached(s.session, command.attachments);
        const { text, answersTo } = this.takeAnswers(command.sessionId, command.text, command.answers, command.skipQuestions);
        if (command.config || s.session.snoozedUntil) this.update(command.sessionId, { ...s.session, ...(command.config ? { config: command.config } : {}), snoozedUntil: undefined });
        return this.startTurn(command.sessionId, text, command.config, true, command.references, attachments, command.remoteReferences,
          undefined, answersTo, partners, command.resourceReferences, command.referenceTitles).turn;
      }
      case "DecideDelegation": {
        const { sessionId, delegationId, decision } = command;
        const card = itemsOf(this.must(sessionId).log).find((i) => i.type === "delegation" && i.delegation.id === delegationId);
        if (card?.type !== "delegation" || card.delegation.state !== "queued" ||
            !card.delegation.permissionRequest || card.delegation.permissionRequest.decision) throw commandError("NotPending", "授权已处理");
        const d = card.delegation;
        const child = decision === "deny" ? undefined : this.createSession(d.projectId, d.runtimeId, {
          title: card.task, titleSource: "delegation", delegatedFrom: { sessionId, delegationId },
        });
        if (child) this.startRun(child.id);
        const delegation = { ...d, permissionRequest: { ...card.delegation.permissionRequest, decision },
          ...(child ? { state: "running" as const, childSessionId: child.id } : { state: "cancelled" as const }) };
        this.append(sessionId, { type: "ItemUpdated", item: { ...card, delegation, status: delegationItemStatus(delegation.state) } });
        return delegation;
      }
      case "CancelTurn": {
        const s = this.must(command.sessionId);
        if (s.activeTurn?.id !== command.turnId) throw new Error("这一轮已经结束");
        this.endTurn(command.sessionId, command.turnId, "cancelled", "用户停止");
        return { type: "Ok" };
      }
      case "DecideApproval":
      case "AnswerQuestion":
      case "SkipQuestion":
        return this.answer(command);
      case "SteerTurn": {
        const { sessionId, turnId, references, referenceTitles, remoteReferences, resourceReferences } = command;
        if (this.must(sessionId).activeTurn?.id !== turnId) throw commandError("TurnNotActive", "这一轮已经结束");
        this.checkReferences(resourceReferences);
        const partners = this.mentioned(command.partners);
        const attachments = this.attached(this.must(sessionId).session, command.attachments);
        const { text, answersTo } = this.takeAnswers(sessionId, command.text, command.answers, command.skipQuestions);
        this.append(sessionId, { type: "ItemAdded", item: {
          type: "userMessage", id: this.id("u"), turnId, status: "completed", text, startedAt: Date.now(),
          ...(references && { references }), ...(referenceTitles && { referenceTitles }), ...(remoteReferences && { remoteReferences }),
          ...(resourceReferences && { resourceReferences }), ...(partners && { partners }), ...(attachments && { attachments }), ...(answersTo && { answersTo }),
        } });
        if (resourceReferences) this.useResources(this.must(sessionId).session, resourceReferences);
        return { type: "Ok" };
      }
      case "Subscribe": {
        const s = this.must(command.sessionId);
        if (command.cursor > s.log.length) throw commandError("InvalidCursor", "Unknown cursor");
        const stream: Stream = { id: this.id("st"), sessionId: command.sessionId, credit: 0, queue: [] };
        if (command.cursor < s.compactedThrough) {
          stream.queue.push({ type: "SnapshotRequired", sessionId: command.sessionId, seq: s.log.length });
        } else {
          stream.queue.push(...s.log.slice(Math.max(0, command.cursor - this.replayOverlap)));
        }
        const subscribed: CommandResult = { type: "Subscribed", streamId: stream.id, highWater: s.log.length };
        const failure = this.loadFailures.get(command.sessionId);
        if (failure) {
          this.loadFailures.set(command.sessionId, "");
          throw commandError("Internal", failure);
        }
        connection.streams.set(stream.id, stream);
        if (failure === "") return new Promise((resolve) => setTimeout(() => resolve(subscribed), 1500));
        return subscribed;
      }
      case "Unsubscribe": {
        connection.streams.delete(command.streamId);
        return { type: "Ok" };
      }
      case "GetSnapshot": {
        const { log } = this.must(command.sessionId);
        const snapshot = snapshotOf(command.sessionId, log);
        if (this.options.features?.readSync || this.options.features?.sessionOverview) snapshot.lastTurnEndedSeq = log.findLast(event => event.type === "TurnEnded")?.seq;
        if (command.limit) {
          const end = command.before ? snapshot.items.findIndex(item => item.id === command.before) : snapshot.items.length;
          if (end < 0) throw commandError("InvalidCursor", "Unknown page");
          const start = Math.max(0, end - command.limit);
          const outside = !command.before && snapshot.items.slice(0, start).filter(item => item.status === "pending" || item.status === "running");
          if (outside && outside.length) snapshot.outsideItems = outside;
          snapshot.items = snapshot.items.slice(start, end);
          if (start) snapshot.before = snapshot.items[0]!.id;
        }
        return snapshot;
      }
      case "InspectPlugin": {
        const manifest = this.pluginSource(command.path);
        const estimatedTokens = pluginInjections(manifest).reduce((sum, item) => sum + item.estimatedTokens, 0);
        return { type: "PluginPreview", manifest, digest: digestOf(command.path), estimatedTokens };
      }
      case "InstallPlugin": {
        const manifest = this.pluginSource(command.path);
        if (command.digest !== digestOf(command.path)) throw commandError("DigestMismatch", "目录内容已变化，请重新预览");
        if (this.plugins.has(manifest.id)) throw commandError("AlreadyInstalled", `已安装 ${manifest.id}`);
        return this.setPlugin(manifest.id, { type: "PluginInfo", manifest, enabled: false, status: "disabled" })!;
      }
      case "SetPluginEnabled": {
        const { error: _, ...plugin } = this.plugin(command.pluginId);
        const { enabled, autoBind } = command;
        if (autoBind && plugin.autoBind === undefined) throw commandError("Forbidden", "这个插件不能对所有任务生效");
        return this.setPlugin(command.pluginId, {
          ...plugin, enabled, status: enabled ? "running" : "disabled",
          ...(plugin.autoBind !== undefined ? { autoBind: enabled && (autoBind ?? plugin.autoBind) } : {}),
        })!;
      }
      case "RemovePlugin":
        this.plugin(command.pluginId);
        this.setPlugin(command.pluginId);
        return { type: "Ok" };
      case "ListPlugins":
        if (command.subscribe !== undefined) connection.plugins = command.subscribe;
        return { type: "PluginList", plugins: [...this.plugins.values()] };
      case "GetPluginView": {
        const { pluginId, viewId, sessionId, projectId, subscribe } = command;
        this.plugin(pluginId);
        const key = JSON.stringify([pluginId, viewId, sessionId, projectId]);
        if (subscribe === true) connection.views.set(key, { type: "PluginViewChanged", pluginId, viewId, sessionId, projectId });
        if (subscribe === false) connection.views.delete(key);
        return { type: "PluginView", pluginId, viewId, content: this.pluginViews.get(`${pluginId}/${viewId}/${sessionId}`)
          ?? this.pluginViews.get(`${pluginId}/${viewId}`) ?? { type: "list", items: [] } };
      }
      case "InvokePluginAction": {
        // 条目上的动作把那一条移到已结束；其余的回显：把填写的值写成结果和一条视图记录。
        const { pluginId, actionId, itemId, sessionId } = command;
        const { actions, panels } = this.plugin(pluginId).manifest.contributes;
        const action = actions?.find((item) => item.id === actionId);
        if (!action) throw commandError("NotFound", `没有动作 ${actionId}`);
        const text = Object.values(command.values).map(String).filter(Boolean).join(" · ") || `${localized(action.title)}完成`;
        const viewId = command.viewId ?? panels?.[0]?.id;
        const own = this.pluginViews.get(`${pluginId}/${viewId}/${sessionId}`);
        const content = own ?? this.pluginViews.get(`${pluginId}/${viewId}`);
        if (viewId && content?.type === "list") {
          const items = itemId
            ? content.items.map((item) => item.id === itemId ? { ...item, group: "finished", status: { zh: "已取消", en: "Cancelled" }, actions: [] } : item)
            : [{ id: this.id("v"), title: action.title, detail: text }, ...content.items];
          this.setPluginView(pluginId, viewId, { ...content, items }, own && sessionId);
        }
        return { type: "PluginActionResult", text };
      }
      case "SetSessionPlugins": {
        const s = this.must(command.sessionId);
        if (s.session.readOnly) throw commandError("ReadOnlySession", "只读会话不能绑定插件");
        if (s.activeTurn) throw commandError("SessionBusy", "会话正在运行，等这一轮结束再改");
        // 创建时就是总管的，解绑后可以重新绑定，工作目录不变。
        const agent = !s.session.topicOf && this.projects.find(({ id }) => id === s.session.projectId)?.path.includes("/agents/");
        if (this.coordinates(command.plugins) && !agent) throw commandError("Forbidden", "Create a new Domo instead. This session was not created as one");
        return this.update(command.sessionId, { ...s.session, plugins: this.managed(s.session.projectId, command.plugins) });
      }
      default:
        throw new Error(`模拟 daemon 不支持 ${command.type}`);
    }
  }
}
