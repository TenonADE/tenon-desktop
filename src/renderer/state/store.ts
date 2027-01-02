// 每台电脑独立维护连接、目录和用户设置。会话用 daemon 分配的 UUID 平铺，归属保存在 SessionSlice.hostId。
import { negotiatePeerFeatures } from "@tenonade/protocol";
import type {
  ArtifactSummary, TodoSummary, ActivitySummary,
  AnswerDevice, AssistSettings, InstructionSettings, DelegatedFrom, Delegation, DisplayIcon, Group, LanStatus, ManagedRemoteProject, Partner, PeerFeatures, PeerIdentity, PeerTarget, PluginInfo, PluginItemPlace, PluginViewContent, Project, RelayStatus, RemoteRuntime,
  RemoteTarget, Runtime, Session, SessionConfig, SessionItem, SessionWorktreeOptions, TrustedClient, UpdateGroup, Welcome,
} from "@tenonade/protocol";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { LOCAL_HOST, type HostInfo, type OpenFailure, type Route } from "../../shared/bridge";
import type { ConnectionStatus } from "../lib/client";
import { isIncoming, sentAt } from "../lib/group-timeline";
import { belowBackground, deriveRowStatus, needOf, pendingBatch, rowFacts, waitsForUser, type RowStatus } from "../lib/row-status";
import { superAgent } from "../lib/plugins";
import { peerName, type RemotePlace } from "../lib/remote";
import { useWindowVisible } from "../lib/preview-pool";
import { failureText } from "../lib/runtime-status";
import { completeConfig, mergeConfig, modeLabel } from "../lib/session-config";
import { canJoin, chatPlace, groupNames, type ChatPlace, type GroupName } from "../lib/sidebar-groups";
import { connections } from "./connections";
import { lastConfig } from "./last-choice";
import type { Input, Outbox } from "./outbox";
import type { PeerUpdates } from "./peer-updates";
import { currentPeer, hasBackgroundWork, type SessionSlice } from "./session-reducer";
import { localized, t } from "../i18n";
import { subagentsOf, subagentName } from "./subagents";

export { LOCAL_HOST };

/** 未传完的原文件和进度只留在内存里。 */
export interface Upload {
  hostId: string;
  key: string;
  file: File;
  status: { progress: number; error?: string };
  waiting?: boolean;
}

export const uploads = create<Record<string, Upload>>(() => ({}));

const storageKey = (name: string, hostId: string) => "tenon:" + name + ":" + hostId;

export function readStored<T>(name: string, hostId: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(storageKey(name, hostId)) ?? "{}") as Record<string, T>;
  } catch {
    return {};
  }
}

export function writeStored(name: string, hostId: string, value: Record<string, unknown>): void {
  localStorage.setItem(storageKey(name, hostId), JSON.stringify(value));
}

export interface ConnectHostRequest {
  hostId: string;
  name: string;
  sessionId: string;
  itemId?: string;
  role: "target" | "source";
}

export interface Draft {
  hostId: string;
  /** null 是不放在任何项目里，没有值时项目列表还没读到。 */
  projectId?: string | null;
  runtimeId?: string;
  /** 仍用默认 Agent 时才跟随探测结果，不覆盖手选或恢复的 Agent。 */
  autoRuntime?: boolean;
  /** Agent 在 remote.peerId 那台电脑上运行，项目和会话仍归 hostId。 */
  remote?: RemoteTarget;
  config?: SessionConfig;
  /** 建好的对话开着自动批准。只管这一次，不记成上次的选择。 */
  unattended?: boolean;
  /** 只供当前项目的这份草稿使用。空对象表示从当前提交创建游离工作树。 */
  worktree?: SessionWorktreeOptions;
  /** 建好后加入的对话分组。 */
  group?: Group;
  /** 工作台入口按条目保存，保留普通新对话里没发出的内容。 */
  workbenchKey?: string;
  /** 正在给哪个总管开新话题。before 是在这之前的新任务草稿，离开时恢复。 */
  topic?: { mainId: string; before: Draft };
}

export interface HostState extends HostInfo {
  icon?: DisplayIcon;
  /** revoked 表示对方不再信任这台电脑，要重新配对。failed 表示没拨通，在等下一次重试，本机就是后台服务没能启动。 */
  connection: { status: ConnectionStatus; detail?: string; revoked?: boolean; failed?: boolean; failure?: OpenFailure };
  /** 当前走的途径，只用来显示，功能不得按它区分。 */
  route?: Route;
  relayTier?: Welcome["relayTier"];
  /** 只在连着时有，断开后对方可能已换版本。旧 daemon 不提供。 */
  daemon?: Welcome["daemon"];
  features: Required<PeerFeatures>;
  /** 这台只能经 relay 连接，本机后台服务升级后才能向它交办。 */
  peerNeedsUpgrade?: boolean;
  /** 目录尚未读到时不能把草稿目标当成已删除。 */
  projectsLoaded?: boolean;
  pluginsLoaded?: boolean;
  runtimesLoaded?: boolean;
  remoteRuntimesLoaded?: boolean;
  projects: Project[];
  runtimes: Runtime[];
  remoteRuntimes: RemoteRuntime[];
  plugins: PluginInfo[];
  deviceId?: string;
  todos?: TodoSummary[];
  todoStatus?: "loading" | "ready" | "failed";
  todoUpdates?: Map<string, TodoSummary | undefined>;
  artifactUpdates?: Map<string, ArtifactSummary | undefined>;
  artifacts?: ArtifactSummary[];
  artifactStatus?: "loading" | "ready" | "failed";
  removedArtifacts?: Set<string>;
  /** 键见 viewKey。读取失败时保留上次的内容。 */
  pluginViews: Record<string, { content?: PluginViewContent; error?: string }>;
  peers: PeerTarget[];
  /** 身份、内网监听和入站信任只从本机 socket 读取。 */
  peerIdentity?: PeerIdentity;
  lanStatus?: LanStatus;
  /** 没有推送，只在设置页打开时查询。 */
  relayStatus?: RelayStatus;
  trustedClients?: TrustedClient[];
  globalDelegationTools?: boolean;
  /** 协作需要审批。旧版 Tenon 没有这一项。 */
  requireApproval?: boolean | undefined;
  assistSettings?: AssistSettings;
  /** 总管自动整理对话的阈值，100 为关闭。 */
  autoRefreshPercent?: number;
  instructionSettings?: InstructionSettings;
  /** 启动 Agent 时是否带上系统代理。 */
  systemProxy?: boolean;
  /** 没读到时省略。 */
  partners?: Partner[];
  /** 这台电脑的更新，见 peer-updates。 */
  updates: PeerUpdates;
  /** Domo 的排序和短文字，以及尚未订阅正文时的侧栏状态。 */
  activities?: Record<string, ActivitySummary>;
  catalog?: "cached" | "current";
  cachedAgents?: string[];
  /** 上传的头像，图片 ID → data URL。 */
  avatars: Record<string, string>;
  /** 旧版电脑的本机已读记录。 */
  readSeq: Record<string, number>;
  /** 会话键为 UUID，新任务草稿用 $draft，新话题用 $topic:总管 ID。 */
  inputs: Record<string, Input>;
  outbox: Record<string, Outbox>;
}

/** 在输入框选好了接着做的 Agent，等发送时才交接。 */
export interface PendingHandoff {
  runtimeId: string;
  remote?: RemoteTarget | undefined;
  config: SessionConfig;
  /** 交接命令的请求 ID。断线后不知道交接成没成，用它重发不会再交接一次。 */
  requestId: string;
  sending?: boolean;
}

export interface AppState {
  mock: boolean;
  hosts: Record<string, HostState> & { local: HostState };
  connectHost?: ConnectHostRequest;
  sessionOrder: string[];
  sessions: Record<string, SessionSlice>;
  /** 界面当前用的时间，每到整分钟更新，见 reminders。 */
  now: number;
  /** null 表示新会话草稿。 */
  selectedId: string | null;
  /** 正在看的对话，打开时或看着时有了新结果。切走前仍留在状态视图的“待查看”。 */
  reviewing?: string;
  /** 面板指定的待办。null 表示在输入框答复，不能用快捷键审批其他项。 */
  requestId?: string | null;
  draft: Draft;
  nextConfig: Record<string, SessionConfig>;
  /** 键是原对话的 ID，只留在内存里，没发送就离开时清掉。 */
  handoffs: Record<string, PendingHandoff>;
  /** 打开会话后要滚到的那一条：一次交回、等待回答的提问卡，或搜到的消息。text 是消息里要露出来的那句。 */
  reveal?: { sessionId: string; find: (item: SessionItem) => boolean; text?: string };
  /** 每加一次，输入框就取得焦点。 */
  focusInput: number;
  /** superAgent 是当前总管的设置，侧栏照常显示。plugin: 后面是电脑 ID、插件 ID 和整页的视图 ID。 */
  todoSelection?: { hostId: string; todoId: string };
  artifactSelection?: { hostId: string; artifactId: string; version?: number };
  page?: "workbench" | "plugins" | "settings" | "superAgent" | `plugin:${string}/${string}/${string}`;
}

/** 带上电脑 ID，后退回来时仍在原来那台电脑上打开。 */
export const pageId = (hostId: string, pluginId: string, viewId: string) => `plugin:${hostId}/${pluginId}/${viewId}` as const;

/** 不是插件整页时返回 undefined。插件和视图的 ID 都不含斜杠。 */
export function parsePage(page: AppState["page"]) {
  const [, hostId, pluginId, viewId] = /^plugin:(.+)\/([^/]+)\/([^/]+)$/.exec(page ?? "") ?? [];
  return hostId && pluginId && viewId ? { hostId, pluginId, viewId } : undefined;
}

/** 不带侧栏的整页。 */
export const isFullPage = ({ page }: Pick<AppState, "page">) => page !== undefined && page !== "superAgent";

/** 没连上时用上次的名称和图标。 */
export function createHost({ id, name }: HostInfo): HostState {
  const inputs = readStored<Input>("inputs", id);
  const outbox = readStored<Outbox>("outbox", id);
  // 旧笔记没有对应产物。只去掉引用，保留原文、其他入口和待确认请求的 ID。
  const keep = (m: { resource?: string }) => m.resource !== "note";
  for (const input of Object.values(inputs)) input.mentions = input.mentions.filter(keep);
  for (const box of Object.values(outbox)) for (const item of box.items) {
    item.mentions = item.mentions.filter(keep);
    if (!item.sent?.resourceReferences) continue;
    const [first, ...rest] = item.sent.resourceReferences.filter(r => r.pluginId !== "workbench" || r.kind !== "note");
    if (first) item.sent.resourceReferences = [first, ...rest];
    else delete item.sent.resourceReferences;
  }
  return {
    id, name, ...readStored("device", id), connection: { status: "connecting" }, features: negotiatePeerFeatures(),
    projects: [], runtimes: [], remoteRuntimes: [], peers: [], plugins: [], pluginViews: {}, avatars: {},
    readSeq: readStored("read-seq", id), inputs, outbox,
    updates: readStored("updates", id),
  };
}

export const useApp = create<AppState>(() => ({
  mock: false,
  hosts: { local: createHost({ id: LOCAL_HOST, name: t("common.localHost") }) },
  sessionOrder: [],
  sessions: {},
  now: Date.now(),
  selectedId: null,
  draft: { hostId: LOCAL_HOST },
  nextConfig: {},
  handoffs: {},
  focusInput: 0,
}));

export function updateHost(id: string, change: Partial<HostState> | ((host: HostState) => Partial<HostState>)): void {
  useApp.setState((state) => {
    const host = state.hosts[id];
    if (!host) return state;
    const patch = typeof change === "function" ? change(host) : change;
    const hosts = { ...state.hosts, [id]: { ...host, ...patch } };
    // 登记里的名称要等 daemon 之间重连才更新，已添加的电脑以它自己的为准。
    if (patch.peers || patch.name) {
      hosts.local = { ...hosts.local, peers: hosts.local.peers.map((peer) => ({ ...peer, name: hosts[peer.peerId]?.name ?? peer.name })) };
    }
    return { hosts };
  });
}

export function updateSlice(id: string, change: (slice: SessionSlice) => SessionSlice): void {
  useApp.setState((state) => {
    const slice = state.sessions[id];
    return slice ? { sessions: { ...state.sessions, [id]: change(slice) } } : state;
  });
}

export const syncsRead = (host: HostState) => host.features.sessionManagement && host.features.readSync;

const readSeqOf = (slice: SessionSlice, host?: HostState) => slice.session?.readSeq ?? host?.readSeq[slice.id] ?? 0;

/** 尚未订阅正文时用摘要判断已读，不能据此推进消息游标。 */
export function readSlice(state: AppState, id: string): SessionSlice | undefined {
  const slice = state.sessions[id];
  if (!slice || slice.stream === "live") return slice;
  const activity = state.hosts[slice.hostId]?.activities?.[id];
  if (!activity?.status) return slice;
  if (activity.status === "running") return { ...slice, lastTurn: undefined };
  if (!activity.endedSeq || activity.endedSeq === slice.lastTurn?.seq) return slice;
  return { ...slice, activeTurnId: undefined, latestTurn: undefined, lastTurn: { status: activity.status, seq: activity.endedSeq } };
}

export function setLocalRead(hostId: string, id: string, seq: number | undefined): void {
  updateHost(hostId, (host) => {
    const readSeq = { ...host.readSeq };
    if (seq === undefined) delete readSeq[id];
    else readSeq[id] = seq;
    writeStored("read-seq", hostId, readSeq);
    return { readSeq };
  });
}

/** 只在可见的消息流末尾记已读。重连追平后再试，撤销改变已读位置本身不触发重发。 */
export function useReadAtEnd(id: string, atEnd: boolean) {
  const visible = useWindowVisible();
  const seq = useApp((state) => state.selectedId === id && !state.page && sessionLive(state, id)
    ? state.sessions[id]?.lastTurn?.seq : undefined);
  useEffect(() => {
    if (!visible || !atEnd || seq === undefined) return;
    const read = () => {
      if (document.hasFocus()) void markRead(id);
    };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [id, atEnd, seq, visible]);
}

export async function markRead(id: string): Promise<void> {
  const state = useApp.getState();
  const host = sessionHost(state, id);
  const slice = state.sessions[id];
  const seq = slice?.lastTurn?.seq;
  if (state.selectedId !== id || state.page || !host || !slice || !seq || !sessionLive(state, id)) return;
  const sync = syncsRead(host);
  // 即使旧的本机记录已读，也要把第一次看到的结果同步给其他设备。
  if (sync ? seq <= (slice.session?.readSeq ?? 0) : slice.cursor <= readSeqOf(slice, host)) return;
  const unread = hasUnreadReply(state, id);
  if (unread) useApp.setState({ reviewing: id });
  if (!sync) return setLocalRead(host.id, id, slice.cursor);

  const connection = connections.get(host.id)!;
  const key = `read:${id}:${seq}`;
  if (connection.inFlight.has(key)) return;
  connection.inFlight.add(key);
  try {
    // 消息流已追平，已读位置随 SessionUpdated 更新。
    await connection.client.request({ type: "UpdateSession", sessionId: id, readSeq: seq });
  } catch {
    // 保留未读，下次回到窗口或末尾时再试。
    const current = useApp.getState();
    if (unread && current.reviewing === id && current.sessions[id]?.lastTurn?.seq === seq) useApp.setState({ reviewing: undefined });
  } finally {
    connection.inFlight.delete(key);
  }
}

// —— 选择器 ——

export const useSlice = <T,>(id: string, pick: (slice: SessionSlice) => T): T | undefined =>
  useApp((state) => {
    const slice = state.sessions[id];
    return slice ? pick(slice) : undefined;
  });

export function sessionHost(state: AppState, id: string): HostState | undefined {
  const slice = state.sessions[id];
  return slice && state.hosts[slice.hostId];
}

export function sessionProject(state: AppState, id: string): Project | undefined {
  const projectId = state.sessions[id]?.session?.projectId;
  return sessionHost(state, id)?.projects.find((project) => project.id === projectId);
}

export function sessionBranch(state: AppState, id: string): string | undefined {
  const workspace = state.sessions[id]?.session?.workspace;
  // 游离 HEAD 的工作区没有分支，不能把项目分支当作它的分支。
  return workspace ? workspace.branch : sessionProject(state, id)?.repository?.branch;
}

export const sessionOnline = (state: AppState, id: string) => {
  const host = sessionHost(state, id);
  return host?.connection.status === "open" && host.catalog !== "cached";
};
/** 电脑的固定身份。其他电脑的 ID 就是它的公钥，本机的从 daemon 读取。 */
export const hostPeerId = (state: AppState, hostId: string) => hostId === LOCAL_HOST ? state.hosts.local.peerIdentity?.peerId : hostId;
/** 某台电脑记录里的 peerId 对应哪台已添加的电脑。 */
export const peerHostId = (state: AppState, peerId: string) => peerId === state.hosts.local.peerIdentity?.peerId ? LOCAL_HOST : peerId;
export const draftHost = (state: AppState) => state.hosts[state.draft.hostId]!;
/** 在别的设备上作答时返回那台设备的名称。在这台电脑上作答时不返回。 */
export function answeredElsewhere(state: AppState, device: AnswerDevice | undefined): string | undefined {
  if (device?.deviceId && device.deviceId === state.hosts.local.peerIdentity?.deviceId) return;
  return device?.name;
}
/** 这个 App 里只有一台电脑，离线和没勾选的也算。 */
export const oneComputer = (state: AppState) => Object.keys(state.hosts).length === 1;
export const composerHost = (state: AppState) => state.selectedId ? sessionHost(state, state.selectedId)! : draftHost(state);

/** 不能改这台电脑和它的项目的名称、图标的原因，能改时为 undefined。 */
export const displayLocked = (host: HostState) =>
  host.connection.status !== "open" ? "display.offline" : host.features.displaySettings ? undefined : "display.unsupported";

/** 这台电脑能不能保存 Domo 的头像。 */
export const supportsAvatar = ({ features }: HostState) => features.superAgentSettings && features.sessionOrganization;

/** 已保存的头像。上传的图片没读到时没有 image。 */
export function useSessionAvatar(id: string) {
  const avatar = useSlice(id, ({ session }) => session?.superAgentSettings?.avatar);
  const image = useApp((state) => avatar?.type === "image" ? sessionHost(state, id)?.avatars[avatar.id] : undefined);
  return { avatar, image };
}

export function peerHostName(state: AppState, peerId: string): string {
  const host = state.hosts[peerHostId(state, peerId)];
  return host?.name ?? t("panels.otherComputer");
}

export function isSuperAgent(state: AppState, id: string): boolean {
  const session = state.sessions[id]?.session;
  const host = sessionHost(state, id);
  return !session?.topicOf && (!!superAgent(session?.plugins, host?.plugins ?? []) || !!host?.cachedAgents?.includes(id));
}

/** 旧 daemon 不报发言时间时，使用已加载的主对话消息。 */
export function domoLastUserMessageAt(state: AppState, id: string) {
  const at = sessionHost(state, id)?.activities?.[id]?.lastUserMessageAt;
  const slice = state.sessions[id];
  if (at !== undefined || !slice) return at;
  const { session, items, pluginTurns, turnTimes } = slice;
  const last = items.findLast(item => item.type === "userMessage" && !item.parentItemId && !isIncoming(session, items, pluginTurns, item));
  return last?.type === "userMessage" ? sentAt(last, items, turnTimes) : undefined;
}

/** 换 Agent 时留在原对话的：Domo 和话题。普通对话会交接到新对话。 */
export const switchesInPlace = (state: AppState, id: string): boolean => !!state.sessions[id]?.session?.topicOf || isSuperAgent(state, id);

/** 能换 Agent 接着做。普通对话要先说过话。 */
export function canHandOff(state: AppState, id: string): boolean {
  const { session, items } = state.sessions[id] ?? {};
  return !!session && !session.readOnly && (switchesInPlace(state, id) || items!.some((item) => item.type === "userMessage"));
}

/** 还没有名字的话题叫“新话题”，其他任务叫“未命名”。 */
export const titleOf = (session: Session | undefined) =>
  // 旧版存下的标题可能带着 Tenon 附加的内容，结尾还可能被截断。
  session?.title?.replace(/\s*(\[Attached:|<\/?tenon-event\b).*/is, "") || t(session?.topicOf ? "topic.new" : "common.unnamedSession");

export function sessionTitle(state: AppState, id: string): string {
  const session = state.sessions[id]?.session;
  return session?.kind === "subagent" ? subagentName(state, id) : titleOf(session);
}

/** 任务归在哪里：项目，或话题所属的总管。总管自己不属于项目。 */
export function belongsTo(state: AppState, id: string): string {
  const topicOf = state.sessions[id]?.session?.topicOf;
  if (topicOf) return t("topic.of", { name: titleOf(state.sessions[topicOf]?.session) });
  if (isSuperAgent(state, id)) return t("app.superAgent");
  const project = sessionProject(state, id);
  return !project || isScratch(project) ? t("sessions.noProject") : project.name;
}

const openedId = (state: AppState) => state.selectedId ?? state.draft.topic?.mainId;

/** 总管和话题共用绑定。其他任务为 undefined。 */
function managedBy(state: AppState, id: string | undefined) {
  const mainId = id && (state.sessions[id]?.session?.topicOf ?? id);
  const host = mainId ? sessionHost(state, mainId) : undefined;
  const binding = superAgent(mainId ? state.sessions[mainId]?.session?.plugins : undefined, host?.plugins ?? []);
  if (!host || !binding) return;
  const local = host.projects.filter((project) => !isScratch(project) && binding.projectIds?.includes(project.id));
  return { local, remote: binding.remoteProjects ?? [] };
}

/** 总管负责的全部项目，本机的在前。保留其他电脑的身份，项目 ID 只在各自的电脑上唯一。 */
export function managedEntries(state: AppState, id = openedId(state)): (Project | ManagedRemoteProject)[] | undefined {
  const entries = managedBy(state, id);
  return entries && [...entries.local, ...entries.remote];
}

/** 文件和面板只能用总管所在电脑上的项目，不含它自己的目录。 */
export function managedProjects(state: AppState, id = openedId(state)): Project[] | undefined {
  return managedBy(state, id)?.local;
}

export const managedName = (project: Project | ManagedRemoteProject) => "id" in project ? project.name : project.name ?? project.projectId;

/** 交办来自哪个对话。跨电脑时只认公钥对应的那台上的，免得写错来源。 */
export function originOf(state: AppState, { sessionId, peerId }: DelegatedFrom): Session | undefined {
  const slice = state.sessions[sessionId];
  return !peerId || slice?.hostId === peerHostId(state, peerId) ? slice?.session : undefined;
}

/** 派出这个任务的会话。不是派出的，或查不到派出方时，返回 undefined。 */
export function dispatcherOf(state: AppState, id: string): Session | undefined {
  const session = state.sessions[id]?.session;
  return session?.delegatedFrom && !session.parentSessionId ? originOf(state, session.delegatedFrom) : undefined;
}

/** 写明任务由对话 from 派出，在另一台电脑上时加上电脑名。 */
export function dispatchedBy(state: AppState, id: string, from: string): string {
  const name = titleOf(state.sessions[from]?.session);
  const hostId = state.sessions[from]?.hostId;
  const computer = hostId !== state.sessions[id]?.hostId && state.hosts[hostId ?? ""]?.name;
  return computer ? t("sidebar.dispatchedFrom", { computer, name }) : t("sidebar.dispatchedBy", { name });
}

/** 任务是哪个 Domo 派出的，隔着几层、从话题里派出的也算。Domo 自己的话题和子 Agent 不算派出。Domo 归档后任务回到普通列表。 */
export function agentBehind(state: AppState, id: string): string | undefined {
  let sent = false;
  for (let session = state.sessions[id]?.session; session;) {
    const from: string | undefined = session.parentSessionId ?? session.delegatedFrom?.sessionId ?? session.topicOf;
    if (from === undefined) return;
    sent ||= !session.parentSessionId && !!session.delegatedFrom;
    if (isSuperAgent(state, from)) return sent && !state.sessions[from]?.session?.archived ? from : undefined;
    session = state.sessions[from]?.session;
  }
}

/** 稍后提醒还没到时间（later），或到了时间、用户还没看过（due）。总管和话题没有提醒。 */
export function reminderOf(state: AppState, id: string): "later" | "due" | undefined {
  const session = state.sessions[id]?.session;
  if (session?.snoozedUntil === undefined || session.topicOf || isSuperAgent(state, id)) return;
  return state.now < session.snoozedUntil ? "later" : "due";
}

export interface GroupedChat extends ChatPlace {
  id: string;
  hostId: string;
  /** 对话分组的 ID。 */
  groupId: string;
}

/** 已进对话分组的对话和它们的位置。Domo 和话题不进分组，绑定前留下的归属忽略。 */
export const groupedChats = (state: AppState): GroupedChat[] => state.sessionOrder.flatMap((id) => {
  const { hostId, session } = state.sessions[id]!;
  if (!session?.group || session.topicOf || isSuperAgent(state, id)) return [];
  return { id, hostId, groupId: session.group.id, ...chatPlace(hostId, state.hosts[hostId]?.projects ?? [], session.projectId) };
});

/** 各台电脑上的对话分组或项目分组。 */
export const savedGroups = (state: AppState, list: UpdateGroup["list"], syncedOnly = false): GroupName[] => groupNames(list === "projects"
  ? Object.values(state.hosts).filter(host => !syncedOnly || host.projectsLoaded)
    .flatMap(({ id: hostId, projects }) => projects.map(({ group }) => ({ hostId, group })))
  : groupedChats(state).filter(({ hostId }) => !syncedOnly || state.hosts[hostId]?.catalog === "current")
    .map(({ id, hostId }) => ({ hostId, group: state.sessions[id]!.session!.group })));

const fits = (state: AppState, hostId: string, projectId: string | undefined, groupId: string) =>
  canJoin(chatPlace(hostId, state.hosts[hostId]?.projects ?? [], projectId), groupedChats(state).filter((chat) => chat.groupId === groupId));

/** 这个对话能进的对话分组，不含已经在的。 */
export function joinableGroups(state: AppState, id: string): Group[] {
  const { hostId, session } = state.sessions[id]!;
  return savedGroups(state, "sessions").filter((group) => group.id !== session?.group?.id && fits(state, hostId, session?.projectId, group.id));
}

/** 草稿建好后加入的对话分组，所选的项目不在分组的范围内时没有。 */
export function draftGroup(state: AppState): Group | undefined {
  const { hostId, projectId, group } = state.draft;
  return group && draftHost(state).features.sessionOrganization && fits(state, hostId, projectId ?? undefined, group.id) ? group : undefined;
}

export function delegationRuntimeLabel(state: AppState, delegation: Delegation) {
  const host = delegation.targetPeerId ? state.hosts[peerHostId(state, delegation.targetPeerId)] : sessionHost(state, delegation.parentSessionId);
  return runtimeLabel(host?.runtimes ?? [], delegation.runtimeId);
}

/** 创建更高权限的任务时，请用户授权的说明。 */
export function grantText(state: AppState, delegation: Delegation): string {
  const { partner, permissionRequest } = delegation;
  const { parentMode, requestedMode } = permissionRequest!;
  const modes = { from: modeLabel(parentMode), to: modeLabel(requestedMode), harness: delegationRuntimeLabel(state, delegation) };
  return partner ? t("delegation.partnerPermission", { ...modes, name: partner.name }) : t("delegation.morePermission", modes);
}

/** 插件列出的一项工作在哪台电脑、哪个项目，由哪个 Agent 做，查不到的部分省略。 */
export function workPlace(state: AppState, hostId: string, { peerId, projectId, runtimeId }: PluginItemPlace) {
  const placeId = peerId ? peerHostId(state, peerId) : hostId;
  const host = state.hosts[placeId];
  const computer = host ? host.name
    : state.hosts[hostId]?.peers.find((peer) => peer.peerId === peerId)?.name ?? t("panels.otherComputer");
  const project = host?.projects.find((item) => item.id === projectId);
  return { hostId: placeId, computer, project, harness: runtimeId && runtimeLabel(host?.runtimes ?? [], runtimeId) };
}

/** 同上，写成电脑的 ID、名称，以及后面的“ · 项目 · Agent”。 */
export function placeOf(state: AppState, hostId: string, place: PluginItemPlace): [string | undefined, string | undefined, string] {
  const { hostId: where, computer, project, harness } = workPlace(state, hostId, place);
  const rest = [project && (isScratch(project) ? t("sessions.noProject") : project.name), harness];
  return [where, computer, rest.filter(Boolean).map((part) => ` · ${part}`).join("")];
}

export function canAddProject(state: AppState, hostId: string = LOCAL_HOST): boolean {
  const host = state.hosts[hostId];
  return host?.connection.status === "open" && host.features.sessionManagement &&
    host.features.projectDirectories;
}

export const canImportSession = (host: HostState, project?: Project) =>
  !!project && !isScratch(project) && host.connection.status === "open" && host.features.sessionImport;

/** 本机的插件都能启停。其他电脑只能启停内置插件，且双方都要支持。 */
export const canTogglePlugin = (host: HostState, plugin: PluginInfo) =>
  host.id === LOCAL_HOST || (!!plugin.builtin && host.features.builtinPlugins);

export const isScratch = (project: Project | undefined) => project?.kind === "scratch";

/** 断线和重连补推期间，轮次信息只是最后一次看到的状态。 */
export const sessionLive = (state: AppState, id: string) => sessionOnline(state, id) && state.sessions[id]?.stream === "live";

function ownForeground(state: AppState, id: string): RowStatus {
  const slice = state.sessions[id];
  if (!slice) return "starting";
  const host = state.hosts[slice.hostId];
  const activity = slice.stream !== "live" && host?.activities?.[id];
  if (activity) {
    if (activity.waitingCount) return "waiting";
    if (activity.status === "running") return sessionOnline(state, id) ? "running" : "stale";
    if (activity.status === "failed") return "error";
    if ((slice.session?.background || activity.delegating) && reminderOf(state, id) !== "due") return sessionOnline(state, id) ? "background" : "stale";
    if (activity.status === "cancelled") return "interrupted";
    if (!slice.runStarted || activity.endedSeq) return reminderOf(state, id) === "due" || hasUnreadReply(state, id) ? "unread" : "idle";
  }
  const status = deriveRowStatus({ ...rowFacts(slice, readSeqOf(slice, host), false, host?.outbox[id]), due: reminderOf(state, id) === "due" });
  if (!sessionLive(state, id) && (status === "running" || status === "starting")) return "stale";
  return status;
}

/** 原生子 Agent 的待答和后台执行归所属对话，完成和失败由父 Agent 消化。 */
function selectForeground(state: AppState, id: string): RowStatus {
  let status = ownForeground(state, id);
  for (const child of subagentsOf(state, id)) {
    const sub = ownForeground(state, child);
    if (sub === "waiting") return "waiting";
    if ((sub === "running" || state.sessions[child]?.session?.background) && belowBackground(status)) status = "background";
  }
  return status;
}

/** 要靠后台工作决定状态的会话才返回，其余为 undefined。 */
const selectQuiet = (state: AppState, id: string) =>
  belowBackground(selectForeground(state, id)) && reminderOf(state, id) !== "due" &&
    (state.sessions[id]?.stream === "live" || !sessionHost(state, id)?.features.sessionOverview ||
      !sessionHost(state, id)?.activities?.[id]) ? state.sessions[id] : undefined;

const backgroundStatus = (slice: SessionSlice | undefined): RowStatus | undefined =>
  slice && hasBackgroundWork(slice) ? slice.stream === "live" ? "background" : "stale" : undefined;

/** 后台工作可能占用行尾图标，回复是否未读要单独判断。 */
export function hasUnreadReply(state: AppState, id: string): boolean {
  const slice = readSlice(state, id);
  return !!slice && !slice.sending && rowFacts(slice, readSeqOf(slice, state.hosts[slice.hostId]), false).unread;
}

export function selectRowStatus(state: AppState, id: string): RowStatus {
  return backgroundStatus(selectQuiet(state, id)) ?? selectForeground(state, id);
}

/** 几个会话的状态，和 ids 一一对应。其他会话流式输出时，不重新遍历这些会话的历史。 */
export function useRowStatuses(ids: string[]): RowStatus[] {
  const statuses = useApp(useShallow((state) => ids.map((id) => selectForeground(state, id))));
  const quiet = useApp(useShallow((state) => ids.map((id) => selectQuiet(state, id))));
  const background = useMemo(() => quiet.map(backgroundStatus), [quiet]);
  return statuses.map((status, index) => background[index] ?? status);
}

export const useRowStatus = (id: string) => useRowStatuses([id])[0]!;

/** 任务为什么需要用户。子 Agent 出错由上级处理。 */
export function selectNeed(state: AppState, id: string) {
  const slice = readSlice(state, id);
  const host = sessionHost(state, id);
  const summary = slice?.stream !== "live" && host?.activities?.[id];
  if (summary && summary.waitingCount) return "waiting";
  const need = slice && needOf(slice, readSeqOf(slice, host), host?.outbox[id]);
  if (summary && need === "waiting") return;
  return need === "error" && slice?.session?.parentSessionId ? undefined : need;
}

/** “需要你”按所属对话归并，Domo 自己的请求只留在它自己的行上。 */
function needSources(state: AppState, id: string): string[] {
  const children = subagentsOf(state, id);
  return isSuperAgent(state, id) ? children : [id, ...children];
}

export function needSource(state: AppState, id: string): string {
  return needSources(state, id).find(key => selectNeed(state, key) === "waiting") ?? id;
}

/** 不同子 Agent 的条目 ID 可以相同。 */
export const requestKey = (sessionId: string, itemId: string) => sessionId + "/" + itemId;

/** 子 Agent 可能还没有父卡片，直接按会话归属找待办。 */
export function requestSources(state: AppState, sessionId: string) {
  return [sessionId, ...subagentsOf(state, sessionId)].flatMap(id => {
    const slice = state.sessions[id];
    return slice?.pendingRequests.length ? [slice] : [];
  });
}

export function requestsOf(sources: SessionSlice[]) {
  return sources.flatMap(slice => slice.pendingRequests.map(id => {
    const item = slice.items[slice.index[id]!] as Extract<SessionItem, { type: "approval" | "delegation" | "question" }>;
    return { item, source: slice.id, key: requestKey(slice.id, id) };
  }));
}

/** 面板可传条目或委派 ID。选中的待办消失后，显示和发消息都以剩下的第一件为准。 */
export function currentRequest(entries: ReturnType<typeof requestsOf>, selected?: string | null) {
  const found = selected ? entries.findIndex(({ item, key }) => key === selected || item.id === selected ||
    (item.type === "delegation" && item.delegation.id === selected)) : -1;
  const at = Math.max(0, found);
  return { at, located: found >= 0, entry: entries[at] };
}

export function childRequestKey(state: AppState, id: string): string | undefined {
  const source = needSource(state, id);
  const item = source !== id && pendingItem(state.sessions[source]!);
  return item ? requestKey(source, item.id) : undefined;
}

/** “需要你”只占一行，角标写明这条对话里实际有几件待答。 */
export function pendingCount(state: AppState, id: string): number {
  return needSources(state, id).reduce((count, key) => {
    const slice = state.sessions[key];
    if (!slice) return count;
    const summary = slice.stream !== "live" && state.hosts[slice.hostId]?.activities?.[key];
    if (summary) return count + summary.waitingCount;
    const batch = pendingBatch(slice, state.hosts[slice.hostId]?.outbox[key]);
    return count + (batch ? 1 : 0) + slice.pendingRequests.filter(item => waitsForUser(slice, item)).length;
  }, 0);
}

/** 等用户处理的一件：审批、委派授权、提问或提问卡。上级 Agent 正在判断的审批不算。 */
export function pendingItem(slice: SessionSlice): SessionItem | undefined {
  const itemOf = (itemId: string) => slice.items[slice.index[itemId]!];
  return slice.pendingRequests.map(itemOf).find((request) => request?.type !== "approval" || !request.reviewingSession)
    ?? (slice.openBatch === undefined ? undefined : itemOf(slice.openBatch));
}

/** 要用户决定什么：要批准的操作、提问内容，或出错原因。 */
export function needText(state: AppState, id: string): string {
  const slice = readSlice(state, id);
  const host = sessionHost(state, id);
  if (!slice) return "";
  const line = (text: string) => text.replace(/[`\s]+/g, " ").trim();
  const item = pendingItem(slice);
  if (item?.type === "approval") {
    const tool = slice.items[slice.index[item.parentItemId]!];
    return t("needs.approve", { what: line(tool?.type === "tool" && tool.command ? tool.command : item.prompt) });
  }
  if (item?.type === "question") return line(item.prompt);
  if (item?.type === "questionBatch") return line(item.questions[0].question);
  if (item?.type === "delegation") return grantText(state, item.delegation);
  const { lastTurn } = slice;
  return lastTurn ? line(failureText(lastTurn, remotePlace(host, lastTurn.remote?.runtimeId, lastTurn.remote?.peerId))) : "";
}

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function runtimeLabel(runtimes: Runtime[], id: string | undefined): string {
  const runtime = runtimes.find((item) => item.id === id);
  if (runtime) return capitalize(runtime.harness);
  const parts = id?.split(":");
  if (parts?.length === 3 && parts[1]) {
    try {
      return capitalize(decodeURIComponent(parts[1]));
    } catch {
      // 编号不合规时原样显示。
    }
  }
  return id ?? t("common.unselected");
}

export function hostRuntime(host: HostState, runtimeId: string, peerId?: string): Runtime | undefined {
  return peerId ? host.remoteRuntimes.find((item) => item.peerId === peerId && item.runtime.id === runtimeId)?.runtime
    : host.runtimes.find((item) => item.id === runtimeId);
}

/** Agent 在其他电脑上时，提示里要写的电脑和 Agent。在本机时为 undefined。 */
export function remotePlace(host: HostState | undefined, runtimeId: string | undefined, peerId: string | undefined): RemotePlace | undefined {
  if (!host || !runtimeId || !peerId) return;
  const runtime = hostRuntime(host, runtimeId, peerId);
  return {
    computer: peerName(peerId, host.peers, host.remoteRuntimes), host: host.name,
    name: runtime ? capitalize(runtime.harness) : runtimeLabel([], runtimeId),
  };
}

export function sessionPlace(state: AppState, id: string): RemotePlace | undefined {
  const session = state.sessions[id]?.session;
  return remotePlace(sessionHost(state, id), session?.runtimeId, session?.remote?.peerId);
}

export function sessionRuntime(state: AppState, session: Session): Runtime | undefined {
  const host = sessionHost(state, session.id);
  return host && hostRuntime(host, session.runtimeId, session.remote?.peerId);
}

export function sessionRuntimeLabel(state: AppState, id: string): string {
  const slice = state.sessions[id];
  const host = sessionHost(state, id);
  const runtimeId = slice?.session?.runtimeId;
  const runtime = host && slice && runtimeId ? hostRuntime(host, runtimeId, currentPeer(slice)) : undefined;
  return runtime ? capitalize(runtime.harness) : runtimeLabel([], runtimeId);
}

/** 新任务或新话题会用的配置。没动过时是这个 Agent 上次用的。 */
export function draftConfig(state: AppState): SessionConfig {
  const { runtimeId, remote, config } = state.draft;
  const runtime = runtimeId ? hostRuntime(draftHost(state), runtimeId, remote?.peerId) : undefined;
  if (!runtime) return config ?? {};
  return config ? completeConfig(runtime, config) : lastConfig(runtime);
}

/** 新任务建好后是否开着自动批准。基础中继看不全要批准的内容，不能开。 */
export const draftUnattended = (state: AppState): boolean => !!state.draft.unattended && draftHost(state).relayTier !== "ordinary";

export const sessionConfig = (state: AppState, id: string): SessionConfig =>
  mergeConfig(state.sessions[id]?.session?.config ?? {}, state.nextConfig[id] ?? {});

export function pluginName(plugins: PluginInfo[], id: string): string {
  const plugin = plugins.find((item) => item.manifest.id === id);
  return plugin ? localized(plugin.manifest.name) : id;
}
