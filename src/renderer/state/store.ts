// 全局状态。会话按 id 分片存放，每个会话只在自己的事件到达时换新对象，选择器取得越窄越少重渲染。
import type {
  PeerFeatures, PeerIdentity, PeerTarget, PluginInfo, PluginViewItem, Project, RemoteRuntime, RemoteTarget, Runtime,
  PermissionMode, SessionPlugin,
} from "@tenonade/protocol";
import { create } from "zustand";
import type { HostInfo } from "../../shared/bridge";
import type { ConnectionStatus } from "../lib/client";
import { rowFacts, deriveRowStatus, type RowStatus } from "../lib/row-status";
import { emptySlice, type SessionSlice } from "./session-reducer";
import { t } from "../i18n";

function readKey(host: HostInfo | null) {
  return host ? "tenon:read-seq:" + host.id : "tenon:read-seq";
}

export function loadReadSeq(host: HostInfo | null): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(readKey(host)) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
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
  permissionMode?: PermissionMode;
  modelId?: string;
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
  /** 每个会话用户上次看过时的 cursor，用来判断未读。 */
  readSeq: Record<string, number>;
  /** 全局委派工具注入开关，打开设置时读取。 */
  globalDelegationTools?: boolean;
  /** 上级 agent 审批的全局开关，打开设置时读取。readOnly 表示当前连接没有修改权限。 */
  agentApproval?: { sessions: boolean; superAgent: boolean; readOnly: boolean };
  settingsOpen: boolean;
}

export const useApp = create<AppState>(() => ({
  mock: false,
  host: null,
  localPort: undefined,
  connection: { status: "connecting" },
  features: {
    peerBinding: false, remoteDelegation: false, delegationSync: false, remoteAttention: false, plugins: false,
    remoteRun: false, pluginPeer: false, agentApproval: false, sessionCollaboration: false,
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
  readSeq: {},
  globalDelegationTools: undefined,
  agentApproval: undefined,
  settingsOpen: false,
}));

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
    localStorage.setItem(readKey(state.host), JSON.stringify(readSeq));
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

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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

/** 插件显示名，列表里没有时（例如目标机上的插件）用 ID。 */
export function pluginName(plugins: PluginInfo[], id: string): string {
  return plugins.find((plugin) => plugin.manifest.id === id)?.manifest.name ?? id;
}
