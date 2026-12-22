// 界面动作：通过协议客户端发命令，把事件流接进 store。
import { decodeCommand } from "@tenonade/protocol";
import type {
  ApprovalDecision, DelegatedFrom, DelegationDecision, DelegationItem, ForkPoint, PeerAccess, PeerGrant, PeerTarget, PluginActionValues,
  ProjectGrant, QuestionAnswer, RemoteTarget, Runtime, SendTurn, Session, SessionConfig, SessionPlugin, SteerTurn,
} from "@tenonade/protocol";
import type { HostInfo, HostResult } from "../../shared/bridge";
import { toastError, toastManager } from "../components/ui/toast";
import { ProtocolClient, RequestError } from "../lib/client";
import { coalesce } from "../lib/coalesce";
import { peerErrorHint } from "../lib/peers";
import { applyPlugins, coordinatorPlugin, isCoordinator, manageProjects, superAgent as agentBinding } from "../lib/plugins";
import { mergeConfig, sameConfig } from "../lib/session-config";
import { withinTask } from "../lib/sidebar-groups";
import { updateFailureTask } from "../lib/update-task";
import type { MockDaemon } from "../lib/mock/mock-daemon";
import { createDemoDaemon } from "../lib/mock/scenario";
import { openPortTransport } from "../lib/port-transport";
import {
  flushInputs, loadDrafts, placeSent, removeQueued, restoreInput, setInput, updateOutbox, type Input, type Queued,
} from "./outbox";
import { emptySlice, receiveLive, reduceSession, sliceFromSnapshot, type SessionSlice } from "./session-reducer";
import {
  cacheLocalPeer, cachedLocalPeer, isScratch, markRead, readStored, selectRowStatus, sessionConfig, sessionRuntime, updateSlice, useApp,
  type AppState, type ConnectHostRequest, type Draft,
} from "./store";
import { t } from "../i18n";

let client: ProtocolClient | undefined;
let demo: MockDaemon | undefined;
/** 当前连接上重新读取项目、任务列表。 */
let lists: Record<"projects" | "sessions", () => Promise<void>>;

export function errorText(error: unknown): string {
  if (error instanceof RequestError && error.error.type === "UnsupportedCapability") {
    return error.error.message ?? t("error.capability", { capability: error.error.capability });
  }
  if (error instanceof RequestError && error.error.type === "CommandError") {
    const { code, message } = error.error;
    if (code === "PermissionDenied") return t("error.permission", { message: message ?? t("error.outOfScope") });
    const hint = peerErrorHint(code);
    if (hint) return hint;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 命令失败时的错误码，非协议错误返回 undefined。 */
export const errorCode = (error: unknown) =>
  error instanceof RequestError && error.error.type === "CommandError" ? error.error.code : undefined;

/** 启动协议客户端。mock 为 true 时连渲染层内的模拟 daemon。openId 是连上后要打开的会话。 */
export function startClient(mock: boolean, host: HostInfo | null, openId?: string): void {
  client?.stop();
  flushInputs();
  live.clear();
  useApp.setState({
    ...useApp.getInitialState(), mock, host, readSeq: readStored<number>("read-seq", host), ...loadDrafts(host), pendingOpen: openId,
  });
  demo = mock ? createDemoDaemon() : undefined;
  const c: ProtocolClient = new ProtocolClient({
    open: demo ? demo.open : (handlers) => openPortTransport(host?.id ?? null, handlers),
    onRuntimes: (update) => useApp.setState((state) => ({
      runtimes: update.type === "ListRuntimesResult" ? update.runtimes
        : state.runtimes.some((runtime) => runtime.id === update.runtime.id)
          ? state.runtimes.map((runtime) => runtime.id === update.runtime.id ? update.runtime : runtime)
          : [...state.runtimes, update.runtime],
    })),
    onPeer: (peer) => useApp.setState((state) => ({ peers: putPeer(state.peers, peer) })),
    onPlugins: (update) => useApp.setState((state) => ({ plugins: applyPlugins(state.plugins, update) })),
    onPluginView: (pluginId) => void loadPluginView(pluginId),
    onListChanged: (list) => void lists[list]().catch((error) => {
      if (c === client) toastError(t("error.listSessions"), errorText(error));
    }),
    onStatus: (status, detail) => {
      if (status !== "open") live.clear();
      useApp.setState({
        connection: { status, ...(detail ? { detail } : {}) }, localPort: undefined, features: c.features,
      });
      if (status === "open") {
        void refresh();
        if (!mock && !host) void refreshLanStatus();
        if (!mock && !host && c.features.peerBinding) void loadPeers();
        if (c.features.plugins) void loadPlugins();
        if (c.features.remoteRun) void loadRemoteRuntimes();
      }
    },
  });
  client = c;
  lists = { projects: coalesce(() => loadProjects(c)), sessions: coalesce(() => loadSessions(c)) };
  c.start();
}

async function refreshLanStatus() {
  const c = must();
  try {
    const { enabled, port } = await c.request({ type: "GetLanStatus" });
    if (client === c && enabled) useApp.setState({ localPort: port });
  } catch (error) {
    if (client === c && useApp.getState().connection.status === "open") {
      toastError(t("error.lanStatus"), errorText(error));
    }
  }
}

export function createPairingOffer() {
  return must().request({ type: "CreatePairingOffer" });
}

/** 只在模拟模式下用：让模拟 daemon 断线，检查横幅、重连和补推。 */
export function simulateDisconnect(): void {
  demo?.dropConnections();
}

function must(): ProtocolClient {
  if (!client) throw new Error(t("error.noClient"));
  return client;
}

function follow(id: string): void {
  const c = must();
  if (c.cursorOf(id) !== undefined) return;
  c.subscribe(
    id,
    {
      onEvent: (event, isLive) => {
        const before = useApp.getState().sessions[id];
        updateSlice(id, (slice) => (isLive ? receiveLive(slice, event, Date.now()) : reduceSession(slice, event)));
        if (event.type === "SessionUpdated") settleConfig(id, before?.session);
        // 正在看的会话，新完成的回复直接算已读。
        const { selectedId, page } = useApp.getState();
        if (event.type === "TurnEnded" && selectedId === id && !page) markRead(id);
        const confirmed = !!before?.pendingRequests.length && !useApp.getState().sessions[id]!.pendingRequests.length;
        if (event.type === "TurnEnded" || confirmed) pump(id);
      },
      onSnapshot: (snapshot) => {
        const before = useApp.getState().sessions[id]?.session;
        updateSlice(id, (slice) => sliceFromSnapshot(snapshot, slice));
        settleConfig(id, before);
      },
      onLive: () => {
        live.add(id);
        pump(id);
      },
    },
    useApp.getState().sessions[id]?.cursor ?? 0,
  );
}

/** 用命令返回的 Session 更新本地记录，例如无人值守开关。 */
function putSession(session: Session): void {
  updateSlice(session.id, (slice) => ({ ...slice, session }));
}

function addSession(session: Session): void {
  useApp.setState((state) => ({
    sessionOrder: state.sessionOrder.includes(session.id) ? state.sessionOrder : [session.id, ...state.sessionOrder],
    sessions: { ...state.sessions, [session.id]: { ...(state.sessions[session.id] ?? emptySlice(session.id)), session } },
  }));
  follow(session.id);
}

async function loadProjects(c: ProtocolClient): Promise<void> {
  const { projects } = await c.request({ type: "ListProjects", ...(c.features.sessionManagement ? { subscribe: true } : {}) });
  if (c !== client) return;
  useApp.setState((state) => ({
    projects,
    draft: { ...state.draft, projectId: state.draft.projectId ?? projects.find((project) => !isScratch(project))?.id },
  }));
}

/** 任务列表以 daemon 返回的为准。从列表消失的任务保留内容，正打开着时能继续看。 */
async function loadSessions(c: ProtocolClient): Promise<void> {
  const { sessions } = await c.request({ type: "ListSessions", ...(c.features.sessionManagement ? { subscribe: true } : {}) });
  if (c !== client) return;
  useApp.setState((state) => ({
    sessionOrder: sessions.map((session) => session.id),
    sessions: {
      ...state.sessions,
      ...Object.fromEntries(sessions.map((session) => [session.id, { ...(state.sessions[session.id] ?? emptySlice(session.id)), session }])),
    },
  }));
  for (const session of sessions) follow(session.id);
}

async function refresh(): Promise<void> {
  const c = must();
  try {
    await Promise.all([lists.projects(), lists.sessions(), c.request({ type: "ListRuntimes", subscribe: true })]);
    if (c !== client) return;
    useApp.setState((state) => ({ draft: { ...state.draft, runtimeId: state.draft.runtimeId ?? state.runtimes[0]?.id } }));
    const pending = useApp.getState().pendingOpen;
    if (pending) {
      openSession(pending);
      useApp.setState({ pendingOpen: undefined });
    }
  } catch (error) {
    if (c === client) toastError(t("error.listSessions"), errorText(error));
  }
}

export function selectSession(id: string | null): void {
  useApp.setState((state) => ({
    selectedId: id,
    page: undefined,
    justRead: id && (selectRowStatus(state, id) === "unread" || (id === state.selectedId && id === state.justRead)) ? id : undefined,
  }));
  if (id) markRead(id);
}

/** 跳到指定会话。不在列表里的（例如已归档的）只订阅并打开。 */
export function openSession(id: string): void {
  follow(id);
  selectSession(id);
}

// —— 任务整理和项目 ——

async function updateSession(change: { sessionId: string; title?: string; archived?: boolean; pinned?: boolean }): Promise<void> {
  const c = must();
  const session = await c.request({ type: "UpdateSession", ...change });
  if (c === client) putSession(session);
}

export async function renameSession(sessionId: string, title: string): Promise<void> {
  try {
    await updateSession({ sessionId, title });
  } catch (error) {
    toastError(t("task.updateFailed"), errorText(error));
  }
}

export async function setPinned(sessionId: string, pinned: boolean): Promise<void> {
  try {
    await updateSession({ sessionId, pinned });
  } catch (error) {
    toastError(t("task.updateFailed"), errorText(error));
  }
}

export async function restoreSession(sessionId: string): Promise<boolean> {
  try {
    await updateSession({ sessionId, archived: false });
    return true;
  } catch (error) {
    toastError(t("task.updateFailed"), errorText(error));
    return false;
  }
}

/** 归档。正打开着它或它的下级时回首页，撤销时再打开。 */
export async function archiveSession(sessionId: string): Promise<void> {
  const c = must();
  try {
    await updateSession({ sessionId, archived: true });
  } catch (error) {
    toastError(t("task.archiveFailed"), errorCode(error) === "SessionBusy" ? t("task.archiveBusy") : errorText(error));
    return;
  }
  if (c !== client) return;
  const { selectedId, sessions } = useApp.getState();
  const opened = selectedId && withinTask((id) => sessions[id]?.session, selectedId, sessionId) ? selectedId : undefined;
  if (opened) newDraft();
  const toast = toastManager.add({
    title: t("task.archived"),
    description: sessions[sessionId]?.session?.title || t("common.unnamedSession"),
    actionProps: {
      children: t("task.undo"),
      onClick: async () => {
        toastManager.close(toast);
        if (!await restoreSession(sessionId)) return;
        // 撤销期间没有去别处时，回到原来打开的任务。
        const { selectedId: now, page } = useApp.getState();
        if (opened && now === null && !page) openSession(opened);
      },
    },
  });
}

/** 已归档的任务，打开对话框时才读，不常驻内存。 */
export async function listArchived(): Promise<Session[]> {
  const { sessions } = await must().request({ type: "ListSessions", includeArchived: true });
  return sessions.filter((session) => session.archived);
}

/** 选一个文件夹登记成项目，并设为新任务的项目。 */
export async function addProject(): Promise<void> {
  const c = must();
  try {
    const path = await window.tenon!.pickDirectory(t("project.pickTitle"));
    if (!path) return;
    const project = await c.request({ type: "AddProject", path });
    if (c !== client) return;
    useApp.setState((state) => ({
      projects: state.projects.some((item) => item.id === project.id) ? state.projects : [...state.projects, project],
    }));
    const { selectedId, page } = useApp.getState();
    if (selectedId !== null || page) newDraft();
    setDraft({ projectId: project.id });
  } catch (error) {
    if (c === client) toastError(t("project.addFailed"), errorText(error));
  }
}

// —— 跨机委派：主机切换与跳转 ——

/** 切换主机（null 为本机），连上后打开 openId。沿用现有的单连接切换，旧主机的界面状态随之清空。 */
export async function switchHost(hostId: string | null, openId?: string): Promise<boolean> {
  return applyHostResult(await window.tenon!.selectHost(hostId), openId);
}

function applyHostResult(result: HostResult, openId?: string): boolean {
  if (!result.ok) {
    toastError(t("host.switchFailed"), result.error);
    return false;
  }
  startClient(false, result.current, openId);
  return true;
}

async function pairedHost(hostId: string): Promise<HostInfo | undefined> {
  const { paired } = await window.tenon!.listHosts();
  return paired.find((host) => host.id === hostId);
}

/** 打开跨主机会话：已配对就切过去；没配对时只给出连接引导，不借 daemon 之间的授权替桌面端取得访问权限。 */
async function openAcross(request: ConnectHostRequest): Promise<void> {
  if (useApp.getState().host?.id === request.hostId) return openSession(request.sessionId);
  try {
    if (await pairedHost(request.hostId)) await switchHost(request.hostId, request.sessionId);
    else useApp.setState({ connectHost: request });
  } catch {
    toastError(t("error.hostList"));
  }
}

/** 点委派卡片：本机委派直接打开受托会话，跨机委派切到目标机再打开。 */
export function openDelegation(item: DelegationItem): void {
  const { delegation } = item;
  const child = delegation.childSessionId;
  if (!child) return;
  if (!delegation.targetPeerId) return openSession(child);
  const name = useApp.getState().peers.find((peer) => peer.peerId === delegation.targetPeerId)?.name ?? delegation.deviceId;
  void openAcross({ hostId: delegation.targetPeerId, name, sessionId: child, role: "target" });
}

/** 受托会话的来源条：跨机委派按 delegatedFrom.peerId 回到发起机。本机就是发起机时切回本机。 */
export function openDelegatedFrom(from: DelegatedFrom): void {
  if (!from.peerId) return openSession(from.sessionId);
  if (from.peerId === cachedLocalPeer()) {
    if (useApp.getState().host === null) return openSession(from.sessionId);
    void switchHost(null, from.sessionId);
    return;
  }
  void openAcross({ hostId: from.peerId, name: from.deviceId ?? t("error.originComputer"), sessionId: from.sessionId, role: "source" });
}

export function closeConnectHost(): void {
  useApp.setState({ connectHost: undefined });
}

/** 在连接引导里配对目标主机。配对成功后桌面端切到它；身份不符时不打开会话。返回错误文字。 */
export async function pairAndOpen(link: string): Promise<string | undefined> {
  const request = useApp.getState().connectHost;
  if (!request) return;
  const result = await window.tenon!.pairHost(link);
  if (!result.ok) return result.error;
  const matched = result.current?.id === request.hostId;
  useApp.setState({ connectHost: undefined });
  applyHostResult(result, matched ? request.sessionId : undefined);
  if (!matched) toastError(t("error.wrongHost"), t("error.wrongHostDetail", { connected: result.current?.name ?? t("error.newHost"), expected: request.name }));
}

export async function cancelDelegation(sessionId: string, delegationId: string): Promise<void> {
  try {
    await must().request({ type: "CancelDelegation", sessionId, delegationId });
  } catch (error) {
    toastError(t("error.cancelDelegation"), errorText(error));
  }
}

// —— 跨机委派：本机配对与授权，只在连本机 daemon 时可用 ——

function putPeer(peers: PeerTarget[], peer: PeerTarget): PeerTarget[] {
  return peers.some((item) => item.peerId === peer.peerId)
    ? peers.map((item) => (item.peerId === peer.peerId ? peer : item))
    : [...peers, peer];
}

export async function loadPeers(): Promise<void> {
  const c = must();
  try {
    const [identity, list] = await Promise.all([
      c.request({ type: "GetPeerIdentity" }),
      c.request({ type: "ListPeers", subscribe: true }),
    ]);
    if (c !== client) return;
    cacheLocalPeer(identity.peerId);
    useApp.setState({ peerIdentity: identity, peers: list.peers });
  } catch (error) {
    if (c === client) toastError(t("error.readPeers"), errorText(error));
  }
}

/** 邀请只在这次请求里经过，不保存、不记日志。格式错误的命令会让 daemon 断开连接，发送前先按协议校验。 */
export async function pairPeer(link: string): Promise<PeerTarget> {
  try {
    decodeCommand({ type: "PairPeer", link });
  } catch {
    throw new Error(t("error.badInvite"));
  }
  const c = must();
  const peer = await c.request({ type: "PairPeer", link });
  if (c === client) useApp.setState((state) => ({ peers: putPeer(state.peers, peer) }));
  return peer;
}

export async function setPeerEnabled(peerId: string, enabled: boolean): Promise<void> {
  const c = must();
  const peer = await c.request({ type: "SetPeerEnabled", peerId, enabled });
  if (c === client) useApp.setState((state) => ({ peers: putPeer(state.peers, peer) }));
}

/** 不是来源机器时返回 null。 */
export async function getPeerGrant(peerId: string): Promise<PeerGrant | null> {
  try {
    return await must().request({ type: "GetPeerGrant", peerId });
  } catch (error) {
    if (errorCode(error) === "NotFound") return null;
    throw error;
  }
}

export function setPeerGrant(
  peerId: string, change: { enabled?: boolean; access?: PeerAccess; projectOverrides?: ProjectGrant[] },
): Promise<PeerGrant> {
  return must().request({ type: "SetPeerGrant", peerId, ...change });
}

export async function forgetPeer(peerId: string): Promise<void> {
  const c = must();
  await c.request({ type: "ForgetPeer", peerId });
  if (c !== client) return;
  const { peers } = await c.request({ type: "ListPeers" });
  if (c === client) useApp.setState({ peers });
}

// —— 插件：安装、启停和移除只限本机，列表、视图、动作和会话绑定随连接的主机 ——

async function loadPlugins(): Promise<void> {
  const c = must();
  try {
    // 列表经 onPlugins 按收帧顺序写入。
    await c.request({ type: "ListPlugins", subscribe: true });
  } catch (error) {
    if (c === client) toastError(t("error.readPlugins"), errorText(error));
  }
}

/** 只读清单和目录内容，不运行插件代码。 */
export const inspectPlugin = (path: string) => must().request({ type: "InspectPlugin", path });
export const installPlugin = (path: string, digest: string) => must().request({ type: "InstallPlugin", path, digest });
export const setPluginEnabled = (pluginId: string, enabled: boolean, peer?: boolean) =>
  must().request({ type: "SetPluginEnabled", pluginId, enabled, ...(peer === undefined ? {} : { peer }) });

export async function removePlugin(pluginId: string): Promise<void> {
  const c = must();
  await c.request({ type: "RemovePlugin", pluginId });
  if (c === client) useApp.setState((state) => ({ plugins: applyPlugins(state.plugins, { type: "PluginUpdated", pluginId }) }));
}

/** 读取插件视图写入 store。subscribe 为 true 时同时订阅变化，同一连接重复订阅只推一次。 */
export async function loadPluginView(pluginId: string, subscribe?: boolean): Promise<void> {
  const c = must();
  try {
    const view = await c.request({ type: "GetPluginView", pluginId, ...(subscribe === undefined ? {} : { subscribe }) });
    if (c === client) useApp.setState((state) => ({ pluginViews: { ...state.pluginViews, [pluginId]: view.items } }));
  } catch (error) {
    if (c === client) toastError(t("error.readPluginView"), errorText(error));
  }
}

export function unsubscribePluginView(pluginId: string): void {
  client?.request({ type: "GetPluginView", pluginId, subscribe: false }).catch(() => {});
}
export const invokePluginAction = (pluginId: string, actionId: string, values: PluginActionValues) =>
  must().request({ type: "InvokePluginAction", pluginId, actionId, values });

/** 整体替换会话绑定的插件，daemon 只在轮次之间接受。 */
export async function setSessionPlugins(sessionId: string, plugins: SessionPlugin[]): Promise<void> {
  putSession(await must().request({ type: "SetSessionPlugins", sessionId, plugins }));
}

export function setDraft(draft: Draft): void {
  useApp.setState((state) => {
    const next = { ...state.draft, ...draft };
    const agent = agentBinding(next.plugins, state.plugins);
    if (state.features.sessionCollaboration && agent && next.projectId) {
      next.plugins = manageProjects(next.plugins!, agent.pluginId, next.projectId, agent.projectIds ?? []);
    }
    return { draft: next };
  });
}

export function newDraft(coordinator = false) {
  const { draft, plugins } = useApp.getState();
  const agent = coordinator ? coordinatorPlugin(plugins) : undefined;
  const coordinators = plugins.filter(isCoordinator).map(({ manifest }) => manifest.id);
  setDraft({ plugins: agent ? [{ pluginId: agent.manifest.id }] : draft.plugins?.filter(({ pluginId }) => !coordinators.includes(pluginId)) });
  selectSession(null);
  useApp.setState((state) => ({ draftOpened: state.draftOpened + 1 }));
}

export async function refreshReferences() {
  const c = must();
  try {
    await lists.sessions();
  } catch (error) {
    if (c === client) toastError(t("error.listSessions"), errorText(error));
  }
}

// —— 远端 Run：会话在当前主机，Run 在它的出站 peer 上，桌面端只连当前主机 ——

/** 读取当前主机各出站 peer 的 Runtime 目录。目录只供选择，创建和交接时由主机重新授权。 */
export async function loadRemoteRuntimes(): Promise<void> {
  const c = must();
  if (!c.features.remoteRun) return;
  try {
    const { runtimes } = await c.request({ type: "ListRemoteRuntimes" });
    if (c === client) useApp.setState({ remoteRuntimes: runtimes });
  } catch (error) {
    if (c === client) toastError(t("error.readRemoteRuntimes"), errorText(error));
  }
}

/** 把会话交给另一个 Runtime。remote 省略时交回当前主机本机。 */
export async function handoff(sessionId: string, toRuntimeId: string, remote?: RemoteTarget): Promise<boolean> {
  try {
    await must().request({ type: "Handoff", sessionId, toRuntimeId, ...(remote ? { remote } : {}) });
    return true;
  } catch (error) {
    toastError(t("error.handoff"), errorText(error));
    return false;
  }
}

// —— 发送、插话和排队 ——

/** 已追上最新事件的会话。没追上时看到的状态可能是旧的，不能据此自动发送。 */
const live = new Set<string>();
/** 这次连接上发出、还在等结果的项。 */
const inFlight = new Set<string>();

const DRAFT = "$draft";
const AGENT_DRAFT = "$agent";

/** 当前输入框对应的草稿键。 */
export const inputKey = (state: AppState) => state.selectedId ?? (agentBinding(state.draft.plugins, state.plugins) ? AGENT_DRAFT : DRAFT);

export type SendMode = "send" | "steer" | "queue";

/** 这段话现在怎么发：空闲时直接发送，进行中能插话就插话，否则排队。协议的插话不能带引用，带引用的一律排队。 */
export function sendModeOf(state: AppState, id: string, mentions: number): SendMode {
  const slice = state.sessions[id];
  if (!slice?.activeTurnId) {
    const waiting = slice?.sending || state.outbox[id]?.items.some((item) => item.sent);
    return waiting ? "queue" : "send";
  }
  const steer = slice.session && sessionRuntime(state, slice.session)?.capabilities.steer;
  return steer && !mentions ? "steer" : "queue";
}

/** 发送输入框里的内容。queue 为 true 时进行中也不插话，排到这一轮之后。 */
export async function sendInput(key: string, queue = false): Promise<void> {
  const state = useApp.getState();
  const input = state.inputs[key];
  const text = input?.text.trim();
  if (!text) return;
  const item: Queued = { id: crypto.randomUUID(), text, mentions: input!.mentions };
  if (key === DRAFT || key === AGENT_DRAFT) return createTask(key, item);
  setInput(key, { text: "", mentions: [] });
  const mode = sendModeOf(state, key, item.mentions.length);
  if (mode === "send") post(key, { ...item, direct: true }, "send");
  else if (mode === "steer" && !queue) post(key, item, "steer");
  else updateOutbox(key, (box) => ({ ...box, items: [...box.items, item] }));
  flushInputs();
}

/** 新建任务并发出第一句话。没建成时内容留在输入框里。 */
async function createTask(key: string, item: Queued): Promise<void> {
  const c = must();
  const { draft, plugins: installed } = useApp.getState();
  const { projectId, runtimeId, remote, plugins } = draft;
  const config = mergeConfig(draft.config ?? {}, {});
  try {
    const agent = agentBinding(plugins, installed);
    if (agent && installed.some((p) => p.manifest.id === agent.pluginId && !p.enabled)) throw new Error(t("error.agentDisabled"));
    if (!projectId || !runtimeId) throw new Error(t("error.pickFirst"));
    // 选了其他电脑上的 Runtime 时一律带 remote；主机不支持时由客户端拒绝，不退回本机。
    const session = await c.request({
      type: "CreateSession", projectId, runtimeId, title: item.text.slice(0, 40),
      ...(remote ? { remote } : {}),
      ...(plugins?.length ? { plugins } : {}),
      ...(Object.keys(config).length ? { config } : {}),
    });
    if (c !== client) return;
    // 插件绑定只对这一个新会话生效，不带到下一个草稿。
    setDraft({ plugins: [], config: undefined });
    addSession(session);
    post(session.id, { ...item, direct: true }, "send");
    setInput(key, { text: "", mentions: [] });
    flushInputs();
    selectSession(session.id);
  } catch (error) {
    if (c === client) toastError(t("error.send"), errorText(error));
  }
}

function commandFor(id: string, { text, mentions }: Input, mode: "send" | "steer"): SendTurn | SteerTurn {
  const state = useApp.getState();
  if (mode === "steer") return { type: "SteerTurn", sessionId: id, turnId: state.sessions[id]!.activeTurnId!, text };
  const [first, ...rest] = mentions.map((mention) => mention.id);
  return {
    type: "SendTurn", sessionId: id, text, ...(first ? { references: [first, ...rest] } : {}),
    ...(state.nextConfig[id] ? { config: sessionConfig(state, id) } : {}),
  };
}

/** 先记下要发的命令再发出，中途退出或断线后可以接着确认。 */
function post(id: string, item: Queued, mode: "send" | "steer"): void {
  const sent = commandFor(id, item, mode);
  updateOutbox(id, (box) => ({ ...box, items: placeSent(box.items, { ...item, sent }) }));
  if (mode === "send") updateSlice(id, (slice) => ({ ...slice, sending: true }));
  void deliver(id, { ...item, sent }, sent);
}

async function deliver(id: string, item: Queued, sent: SendTurn | SteerTurn): Promise<void> {
  const c = must();
  inFlight.add(item.id);
  try {
    const result = await c.request(sent, item.id);
    if (c !== client) return;
    removeQueued(id, item.id);
    // 重发时这一轮可能早已开始甚至结束，已看到它的条目就不再算发送中。
    if (result.type === "Turn") {
      updateSlice(id, (slice) => ({ ...slice, sending: !slice.items.some((entry) => entry.turnId === result.id) }));
    }
  } catch (error) {
    if (c !== client) return;
    if (sent.type === "SendTurn") updateSlice(id, (slice) => ({ ...slice, sending: false }));
    // 断线时不知道有没有送到，留着命令，重连后用同一个 ID 再发。
    if (!(error instanceof RequestError) && useApp.getState().connection.status !== "open") return;
    refused(id, item, sent, error);
  } finally {
    inFlight.delete(item.id);
  }
  pump(id);
}

/** daemon 明确没有收下：插话转为排队；直接发送的退回输入框；排队的停住等用户决定。 */
function refused(id: string, item: Queued, sent: SendTurn | SteerTurn, error: unknown): void {
  const code = errorCode(error);
  const busy = sent.type === "SendTurn" && (code === "TurnBusy" || code === "SessionBusy");
  if (item.direct && !busy) {
    updateOutbox(id, ({ items }) => ({ items: items.filter((entry) => entry.id !== item.id), paused: true }));
    restoreInput(id, item);
    toastError(t("error.send"), errorText(error));
    return;
  }
  const { text, mentions } = item;
  const stop = sent.type === "SendTurn" && !busy;
  updateOutbox(id, (box) => ({
    items: box.items.map((entry) => entry.id === item.id ? { id: item.id, text, mentions } : entry),
    ...(box.paused || stop ? { paused: true } : {}),
  }));
  // 插话时这一轮刚好结束，接着当新的一轮发出，不必打扰用户。
  if (sent.type === "SteerTurn" && code !== "TurnNotActive") toastError(t("queue.steerFailed"), errorText(error));
  if (stop) toastError(t("queue.sendFailed"), errorText(error));
  // 别的操作占着会话时不一定有轮次事件，稍后再试。
  if (busy) setTimeout(() => pump(id), 1000);
}

/** 推进一个会话的队列：重发结果不明的；空闲、没有等用户确认的事且上一轮正常结束时，发出下一条。 */
function pump(id: string): void {
  const { outbox, sessions } = useApp.getState();
  const box = outbox[id];
  const slice = sessions[id];
  if (!box || !slice || !live.has(id)) return;
  for (const item of box.items) if (item.sent && !inFlight.has(item.id)) void deliver(id, item, item.sent);
  if (box.paused || isBusy(slice) || slice.pendingRequests.length || box.items.some((item) => item.sent)) return;
  if (slice.lastTurn?.status === "completed") post(id, box.items[0]!, "send");
  else updateOutbox(id, (current) => ({ ...current, paused: true }));
}

const isBusy = (slice: SessionSlice) => slice.activeTurnId !== undefined || slice.sending;

/** 不再等：进行中就插话，空闲就作为下一轮发出。 */
export function sendQueuedNow(id: string, itemId: string): void {
  const state = useApp.getState();
  const item = state.outbox[id]?.items.find((entry) => entry.id === itemId);
  if (!item || item.sent) return;
  const mode = sendModeOf(state, id, item.mentions.length);
  if (mode !== "queue") post(id, item, mode);
}

/** 停住的队列接着发。 */
export function resumeQueue(id: string): void {
  updateOutbox(id, ({ items }) => ({ items }));
  const { outbox, sessions } = useApp.getState();
  const first = outbox[id]?.items[0];
  if (first && !first.sent && !isBusy(sessions[id]!)) post(id, first, "send");
}

/** 放回输入框修改。 */
export function editQueued(id: string, item: Queued): void {
  removeQueued(id, item.id);
  restoreInput(id, item);
}

/** 改当前任务的模型、选项或放行方式。新任务直接生效，已有任务随下一轮发出。 */
export function changeConfig(change: SessionConfig): void {
  const { selectedId: id, draft } = useApp.getState();
  if (!id) return setDraft({ config: mergeConfig(draft.config ?? {}, change) });
  useApp.setState((state) => ({ nextConfig: { ...state.nextConfig, [id]: { ...state.nextConfig[id], ...change } } }));
  settleConfig(id);
}

/** 改动已随一轮生效，或换了助手后不再适用，就清掉。before 是更新前的会话。 */
function settleConfig(id: string, before?: Session): void {
  const state = useApp.getState();
  const session = state.sessions[id]?.session;
  if (!state.nextConfig[id] || !session) return;
  if ((before ?? session).runtimeId === session.runtimeId && !sameConfig(session.config, sessionConfig(state, id))) return;
  const { [id]: _, ...nextConfig } = state.nextConfig;
  useApp.setState({ nextConfig });
}

export async function stopTurn(sessionId: string): Promise<void> {
  const turnId = useApp.getState().sessions[sessionId]?.activeTurnId;
  if (!turnId) return;
  try {
    await must().request({ type: "CancelTurn", sessionId, turnId });
  } catch (error) {
    toastError(t("error.stop"), errorText(error));
  }
}

export async function decideDelegation(sessionId: string, delegationId: string, decision: DelegationDecision) {
  try {
    await must().request({ type: "DecideDelegation", sessionId, delegationId, decision });
  } catch (error) {
    toastError(t("error.approval"), errorText(error));
  }
}

export async function decideApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void> {
  try {
    await must().request({ type: "DecideApproval", sessionId, approvalId, decision });
  } catch (error) {
    toastError(t("error.approval"), errorText(error));
  }
}

export async function answerQuestion(sessionId: string, questionId: string, answer: QuestionAnswer): Promise<boolean> {
  try {
    await must().request({ type: "AnswerQuestion", sessionId, questionId, answer });
    return true;
  } catch (error) {
    toastError(t("error.answer"), errorText(error));
    return false;
  }
}

export async function setUnattended(sessionId: string, enabled: boolean): Promise<void> {
  try {
    putSession(await must().request({ type: "SetUnattended", sessionId, enabled }));
  } catch (error) {
    toastError(t(enabled ? "error.unattendedOn" : "error.unattendedOff"), errorText(error));
  }
}

export function getSessionInjections(sessionId: string) {
  return must().request({ type: "GetSessionInjections", sessionId });
}

export function setDelegationTools(sessionId: string, enabled: boolean) {
  return must().request({ type: "SetDelegationTools", sessionId, enabled });
}

export async function loadGlobalDelegationTools(): Promise<void> {
  try {
    const { enabled } = await must().request({ type: "GetGlobalDelegationTools" });
    useApp.setState({ globalDelegationTools: enabled });
  } catch (error) {
    toastError(t("error.readDelegationTools"), errorText(error));
  }
}

export async function setGlobalDelegationTools(enabled: boolean): Promise<void> {
  try {
    const result = await must().request({ type: "SetGlobalDelegationTools", enabled });
    useApp.setState({ globalDelegationTools: result.enabled });
  } catch (error) {
    toastError(t("error.setDelegationTools"), errorText(error));
  }
}

/** 读取或修改上级 agent 审批开关。无权限时开关只读，其他失败弹出提示。 */
async function agentApprovalRequest(command: { type: "GetAgentApproval" } | { type: "SetAgentApproval"; sessions: boolean; superAgent: boolean }): Promise<void> {
  const current = useApp.getState().agentApproval;
  try {
    const { sessions, superAgent } = await must().request(command);
    useApp.setState({ agentApproval: { sessions, superAgent, readOnly: false } });
  } catch (error) {
    if (errorCode(error) === "PermissionDenied") {
      useApp.setState({ agentApproval: { sessions: current?.sessions ?? false, superAgent: current?.superAgent ?? true, readOnly: true } });
    } else {
      toastError(t(command.type === "GetAgentApproval" ? "error.readAgentApproval" : "error.setAgentApproval"), errorText(error));
    }
  }
}

export const loadAgentApproval = () => agentApprovalRequest({ type: "GetAgentApproval" });

export const setAgentApproval = (change: Partial<{ sessions: boolean; superAgent: boolean }>) => {
  const { sessions = false, superAgent = true } = { ...useApp.getState().agentApproval, ...change };
  return agentApprovalRequest({ type: "SetAgentApproval", sessions, superAgent });
};

/** 打开主区的插件页或设置页；传 undefined 回到刚才的任务或首页。 */
export function setPage(page: AppState["page"]): void {
  useApp.setState({ page });
  const { selectedId } = useApp.getState();
  if (!page && selectedId) markRead(selectedId);
  if (page !== "settings") return;
  void loadGlobalDelegationTools();
  if (useApp.getState().features.agentApproval) void loadAgentApproval();
  const { mock, host, features } = useApp.getState();
  if (!mock && !host && features.peerBinding) void loadPeers();
}

// 刷新类命令返回完整 Runtime，客户端已按收帧顺序写进目录；这里只把失败交给调用方显示。
export const refreshRuntime = (runtimeId: string) => must().request({ type: "RefreshRuntime", runtimeId });
export const refreshQuota = (runtimeId: string) => must().request({ type: "RefreshQuota", runtimeId });
export const checkRuntimeUpdate = (runtimeId: string) => must().request({ type: "CheckRuntimeUpdate", runtimeId });
export const updateRuntime = (runtimeId: string) => must().request({ type: "UpdateRuntime", runtimeId });

async function refreshProjects(c: ProtocolClient): Promise<void> {
  const { projects } = await c.request({ type: "ListProjects" });
  if (c === client) useApp.setState({ projects });
}

export async function forkSession(sessionId: string, at: ForkPoint): Promise<void> {
  const c = must();
  try {
    const session = await c.request({ type: "ForkSession", sessionId, at });
    if (c !== client) return;
    addSession(session);
    selectSession(session.id);
  } catch (error) {
    toastError(t("error.fork"), errorText(error));
  }
}

/** 新建无项目会话处理 CLI 更新失败：发出处理目标后打开它，不自动执行任何命令。 */
export async function handUpdateFailureToAgent(failed: Runtime, runtimeId: string, message: string): Promise<boolean> {
  const c = must();
  let sessionId: string | undefined;
  try {
    const session = await c.request({
      type: "CreateSession", runtimeId, delegationTools: false, title: t("updateTask.title", { harness: failed.harness }),
    });
    if (c !== client) return false;
    sessionId = session.id;
    addSession(session);
    await refreshProjects(c);
    selectSession(session.id);
    updateSlice(session.id, (slice) => ({ ...slice, sending: true }));
    await c.request({ type: "SendTurn", sessionId: session.id, text: updateFailureTask(failed, message) });
    return true;
  } catch (error) {
    if (c !== client) return false;
    if (sessionId) updateSlice(sessionId, (slice) => ({ ...slice, sending: false }));
    toastError(t("error.handToAgent"), errorText(error));
    return false;
  }
}
