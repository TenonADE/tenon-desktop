// 全局状态。会话按 id 分片存放，每个会话只在自己的事件到达时换新对象，选择器取得越窄越少重渲染。
import type {
  PeerFeatures, PeerIdentity, PeerTarget, PluginInfo, PluginViewItem, Project, RemoteRuntime, RemoteTarget, Runtime,
  Session, SessionConfig, SessionPlugin,
} from "@tenonade/protocol";
import { create } from "zustand";
import type { HostInfo } from "../../shared/bridge";
import type { ConnectionStatus } from "../lib/client";
import { rowFacts, deriveRowStatus, type RowStatus } from "../lib/row-status";
import { mergeConfig } from "../lib/session-config";
import type { Input, Outbox } from "./outbox";
import { emptySlice, type SessionSlice } from "./session-reducer";
import { t } from "../i18n";

const storageKey = (name: string, host: HostInfo | null) => "tenon:" + name + (host ? ":" + host.id : "");

/** 按电脑分开存的一份记录。 */
export function readStored<T>(name: string, host: HostInfo | null): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(storageKey(name, host)) ?? "{}") as Record<string, T>;
  } catch {
    return {};
  }
}

export function writeStored(name: string, host: HostInfo | null, value: Record<string, unknown>): void {
  localStorage.setItem(storageKey(name, host), JSON.stringify(value));
}

const LOCAL_PEER_KEY = "tenon:local-peer";

/** 本机 daemon 的跨机身份。连到远端主机时无法查询，用上次连本机时记下的值找回发起会话。 */
export function cachedLocalPeer(): string | undefined {
  return localStorage.getItem(LOCAL_PEER_KEY) ?? undefined;
}

export function cacheLocalPeer(peerId: string): void {
  localStorage.setItem(LOCAL_PEER_KEY, peerId);
}

/** 点委派卡片或来源条时要连接的主机还没和桌面端配对。 */
export interface ConnectHostRequest {
  hostId: string;
  name: string;
  sessionId: string;
  /** source 表示回到发起会话所在的主机，target 表示去目标机。 */
  role: "target" | "source";
}

export interface Draft {
  projectId?: string;
  runtimeId?: string;
  remote?: RemoteTarget;
  plugins?: SessionPlugin[];
  config?: SessionConfig;
}

export interface AppState {
  mock: boolean;
  host: HostInfo | null;
  localPort?: number;
  connection: { status: ConnectionStatus; detail?: string };
  /** 与当前主机协商出的跨机能力。 */
  features: Required<PeerFeatures>;
  /** 当前为本机且 daemon 支持配对时才有。 */
  peerIdentity?: PeerIdentity;
  peers: PeerTarget[];
  /** 已安装的插件，协商到 plugins 时订阅。 */
  plugins: PluginInfo[];
  /** 打开过的插件视图，收到 PluginViewChanged 后重新读取。 */
  pluginViews: Record<string, PluginViewItem[]>;
  /** 切换主机后，会话列表读到时要打开的会话。 */
  pendingOpen?: string;
  connectHost?: ConnectHostRequest;
  projects: Project[];
  runtimes: Runtime[];
  /** 其他电脑上的 Runtime，协商到 remoteRun 时向当前主机读取。 */
  remoteRuntimes: RemoteRuntime[];
  sessionOrder: string[];
  sessions: Record<string, SessionSlice>;
  /** null 表示新会话草稿。 */
  selectedId: string | null;
  /** remote 表示 runtimeId 是 remote.peerId 上的 Runtime，会话在其他电脑上运行并用镜像。 */
  draft: Draft;
  /** 输入框里还没发出的内容。键是会话 ID，新任务用 "$draft"，总管用 "$agent"。 */
  inputs: Record<string, Input>;
  /** 每个会话正在发送和排队等待的内容。 */
  outbox: Record<string, Outbox>;
  /** 每个会话改过、等下一轮带上的配置。 */
  nextConfig: Record<string, SessionConfig>;
  /** 每次点“新任务”加一，已经在首页时也据此把焦点放回输入框。 */
  draftOpened: number;
  /** 每个会话用户上次看过时的 cursor，用来判断未读。 */
  readSeq: Record<string, number>;
  /** 打开时还有新回复的任务，离开前仍留在“有新回复”里，免得一点开就换位置。 */
  justRead?: string;
  /** 全局委派工具注入开关，打开设置时读取。 */
  globalDelegationTools?: boolean;
  /** 上级 agent 审批的全局开关，打开设置时读取。readOnly 表示当前连接没有修改权限。 */
  agentApproval?: { sessions: boolean; superAgent: boolean; readOnly: boolean };
  /** 主区当前显示的独立页面，省略时显示任务或首页。 */
  page?: "plugins" | "settings";
}

export const useApp = create<AppState>(() => ({
  mock: false,
  host: null,
  localPort: undefined,
  connection: { status: "connecting" },
  features: {
    peerBinding: false, remoteDelegation: false, delegationSync: false, remoteAttention: false, plugins: false,
    remoteRun: false, pluginPeer: false, agentApproval: false, sessionCollaboration: false,
    attachments: false, sessionManagement: false,
  },
  peerIdentity: undefined,
  peers: [],
  plugins: [],
  pluginViews: {},
  pendingOpen: undefined,
  connectHost: undefined,
  projects: [],
  runtimes: [],
  remoteRuntimes: [],
  sessionOrder: [],
  sessions: {},
  selectedId: null,
  draft: {},
  inputs: {},
  outbox: {},
  nextConfig: {},
  draftOpened: 0,
  readSeq: {},
  globalDelegationTools: undefined,
  agentApproval: undefined,
  page: undefined,
}));

/** 只有本机 daemon 接受添加项目。 */
export const canAddProject = (state: AppState) => !state.host && state.features.sessionManagement;

/** 省略项目创建的会话落在 daemon 分配的临时工作区里。 */
export const isScratch = (project: Project | undefined) => project?.kind === "scratch";

export function updateSlice(id: string, change: (slice: SessionSlice) => SessionSlice): void {
  useApp.setState((state) => ({
    sessions: { ...state.sessions, [id]: change(state.sessions[id] ?? emptySlice(id)) },
  }));
}

export function markRead(id: string): void {
  const cursor = useApp.getState().sessions[id]?.cursor ?? 0;
  if ((useApp.getState().readSeq[id] ?? -1) >= cursor) return;
  useApp.setState((state) => {
    const readSeq = { ...state.readSeq, [id]: cursor };
    writeStored("read-seq", state.host, readSeq);
    return { readSeq };
  });
}

// —— 选择器 ——

export const useSlice = <T,>(id: string, pick: (slice: SessionSlice) => T): T | undefined =>
  useApp((state) => {
    const slice = state.sessions[id];
    return slice ? pick(slice) : undefined;
  });

export function selectRowStatus(state: AppState, id: string): RowStatus {
  const slice = state.sessions[id];
  if (!slice) return "starting";
  return deriveRowStatus(rowFacts(slice, state.readSeq[id] ?? 0));
}

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** 不在本机目录里的 Runtime（例如跨机委派的目标）按 daemon 的 `设备:harness:账号` 编号取 harness。 */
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

/** 会话所用 Runtime 的名称。在其他电脑上运行时按 peerId 在远端目录里找，找不到再按编号推断。 */
export function sessionRuntimeLabel(state: AppState, runtimeId: string | undefined, peerId: string | undefined): string {
  const remote = peerId ? state.remoteRuntimes.find((item) => item.peerId === peerId && item.runtime.id === runtimeId) : undefined;
  return remote ? capitalize(remote.runtime.harness) : runtimeLabel(peerId ? [] : state.runtimes, runtimeId);
}

/** 会话所用的 Runtime。在其他电脑上运行时取远端目录里的。 */
export const sessionRuntime = (state: AppState, { runtimeId, remote }: Pick<Session, "runtimeId" | "remote">): Runtime | undefined => remote
  ? state.remoteRuntimes.find((item) => item.peerId === remote.peerId && item.runtime.id === runtimeId)?.runtime
  : state.runtimes.find((item) => item.id === runtimeId);

/** 会话下一轮要用的配置。 */
export const sessionConfig = (state: AppState, id: string): SessionConfig =>
  mergeConfig(state.sessions[id]?.session?.config ?? {}, state.nextConfig[id] ?? {});

/** 插件显示名，列表里没有时（例如目标机上的插件）用 ID。 */
export function pluginName(plugins: PluginInfo[], id: string): string {
  return plugins.find((plugin) => plugin.manifest.id === id)?.manifest.name ?? id;
}
