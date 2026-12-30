// 界面动作：通过协议客户端发命令，把事件流接进 store。
import { applyNoteUpdate, applyTodoUpdate, deviceHost, deviceName, restoreWorkbench, syncWorkbench, todosOnline } from "./workbench";
import { applyArtifactUpdate, artifactsEnabled } from "./artifacts";
import { prependHistory } from "./session-reducer";
import { decodeCommand } from "@tenonade/protocol";
import { create } from "zustand";
import type {
  ImportableSession, ProjectSettings,
  Avatar, AvatarUpdate, ProjectAvatar, ProjectAvatarUpdate, ReadAvatar, ReadProjectAvatar, Group, PinScope, UpdateGroup, UpdateProject, UpdateSession, SetAssistSettings, SetInstructionSettings, ApprovalDecision, CreateSession, DelegatedFrom, DelegationDecision, DelegationItem, ForkPoint, MessageMatch, Partner, PeerGrant, PeerIdentity, PeerTarget, InvokePluginAction,
  QuestionAnswer, WorkbenchSession, RemoteTarget, Runtime, OpenTopic, TopicMessage, SearchMessages, SendTurn, Session, SessionConfig, SessionItem, SessionPlugin, SetRelay, SetSuperAgentSettings, SteerTurn, TopicResultItem,
} from "@tenonade/protocol";
import { isWsl, ROUTES, type HostInfo } from "../../shared/bridge";
import { toastError, toastManager } from "../components/ui/toast";
import { ProtocolClient, RequestError } from "../lib/client";
import { MAX_ATTACHMENTS } from "../lib/attachments";
import { imageUrl } from "../lib/avatar-image";
import { coalesce } from "../lib/coalesce";
import { peerErrorHint } from "../lib/peers";
import { choiceKey, remoteErrorHint, type RemotePlace } from "../lib/remote";
import { applyPlugins } from "../lib/plugins";
import { answeredCount, picksOf, resultsOf } from "../lib/question-batch";

import { mergeConfig, sameConfig } from "../lib/session-config";
import { chatPlace, folderOf, leavingChats, withinTask } from "../lib/sidebar-groups";
import { whenText } from "../lib/snooze";
import { isLongText } from "../lib/text";
import { carryMode, isResult } from "../lib/topics";
import { updateFailureTask } from "../lib/update-task";
import type { MockDaemon } from "../lib/mock/mock-daemon";
import { createDemoHosts, demoRemote, pairDemoHost } from "../lib/mock/scenario";
import { openPortTransport } from "../lib/port-transport";
import {
  DRAFT, DRAFT_HOST, hasInput, startsTodo, askedBatch, flushInputs, inputHost, isDraftKey, placeSent, removeQueued, restoreInput, setAnswers, setInput, shiftMentions, updateOutbox, type Input, type Outbox, type Queued,
} from "./outbox";
import { lastAssistant, lastConfig, lastModel, rememberChoice } from "./last-choice";
import { setRoleDraft } from "./role-drafts";
import { dropPanelSessions, openNotePanel } from "./panels";
import { dropUsageSessions } from "./usage";
import { clientFor, connections, viewKey, type Connection, type ViewRef } from "./connections";
import { attachmentError, canAttach, clearAttachments, resumeUploads } from "./attachments";
import { notifyCaughtUp, notifyLive } from "./notifications";
import { ChatCache } from "./chat-cache";
import { syncUpdates } from "./peer-updates";
import { forgetHost, pickPageHost, startHostId, useShell, type ProjectMove } from "./shell";
import { emptySlice, hasBackgroundWork, receiveLive, reduceSession, sliceFromSnapshot, type SessionSlice } from "./session-reducer";
import {
  LOCAL_HOST, oneComputer, composerHost, createHost, draftConfig, draftGroup, draftHost, draftUnattended, groupedChats, hostRuntime, isFullPage, isScratch, isSuperAgent, peerHostId, remotePlace, savedGroups, sessionConfig, sessionHost, sessionLive, sessionOnline, sessionPlace, sessionProject, sessionRuntime, switchesInPlace, titleOf,
  currentRequest, readSlice, reminderOf, requestsOf, requestSources, setLocalRead, syncsRead, updateHost, updateSlice, uploads, useApp, writeStored, type HostState,
  type AppState, type ConnectHostRequest, type Draft, type GroupedChat, type PendingHandoff,
} from "./store";
import { joinList, t } from "../i18n";

/** 用其他电脑上的 Agent 时传 place，写明去哪台电脑处理。 */
export function errorText(error: unknown, place?: RemotePlace): string {
  if (error instanceof RequestError && error.error.type === "UnsupportedCapability") {
    return error.error.message ?? t("error.capability");
  }
  if (error instanceof RequestError && error.error.type === "CommandError") {
    const { code, message } = error.error;
    if (code === "AttachmentNotFound") return attachmentError(error);
    const remoteHint = remoteErrorHint(code, place, message);
    if (remoteHint) return remoteHint;
    if (code === "PeerUnsupported" && message) return message;
    if (code === "PermissionDenied") return t("error.permission", { message: message ?? t("error.outOfScope") });
    if (code === "LanListenFailed") return t("error.lanListen", { port: useApp.getState().hosts.local.lanStatus?.port ?? "" });
    if (code === "LanConfigFailed") return t("error.lanConfig");
    if (code === "PartnerNameTaken") return t("partner.sameName");
    if (code === "PartnerLimitReached") return t("partner.limit");
    if (code === "RelayTokenRequired") return t("error.relayToken");
    const hint = peerErrorHint(code);
    if (hint) return hint;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 命令失败时的错误码，非协议错误返回 undefined。 */
export const errorCode = (error: unknown) =>
  error instanceof RequestError && error.error.type === "CommandError" ? error.error.code : undefined;

let unwatchHosts: (() => void) | undefined;
let unwatchSelection: (() => void) | undefined;
let lastChat: string | null = null;

function restoreSelection(hostId: string) {
  const state = useApp.getState();
  if (!lastChat || state.selectedId || state.page || state.focusInput) return;
  const id = state.sessionOrder.find(key => state.sessions[key]?.hostId === hostId && lastChat === JSON.stringify([hostId, key]));
  if (id) selectSession(id, undefined, true);
}

function sessionConnection(id: string): Connection {
  const slice = useApp.getState().sessions[id];
  const connection = slice && connections.get(slice.hostId);
  if (!connection) throw new Error(t("error.noClient"));
  return connection;
}

const sessionClient = (id: string) => sessionConnection(id).client;

const active = (client: ProtocolClient) => connections.get(client.hostId)?.client === client;

export function stopClients(): void {
  unwatchHosts?.();
  unwatchHosts = undefined;
  unwatchSelection?.();
  unwatchSelection = undefined;
  flushInputs();
  for (const { client, cache } of connections.values()) {
    cache.stop();
    client.stop();
    clearAttachments(client.hostId);
  }
  connections.clear();
}

/** 本机独立启动，即使配对文件读取失败也能正常使用。 */
export function startClients(mock: boolean): void {
  stopClients();
  const local = createHost({ id: LOCAL_HOST, name: t("common.localHost") });
  useApp.setState({ ...useApp.getInitialState(), mock, hosts: { local }, draft: defaultDraft(local) }, true);
  restoreWorkbench();
  lastChat = !mock ? localStorage.getItem("tenon:last-chat") : null;
  if (!mock) unwatchSelection = useApp.subscribe(({ selectedId, sessions }, before) => {
    if (selectedId === before.selectedId) return;
    lastChat = null;
    const slice = selectedId && sessions[selectedId];
    localStorage.setItem("tenon:last-chat", slice ? JSON.stringify([slice.hostId, slice.id]) : "");
  });
  const savedHost = localStorage.getItem(DRAFT_HOST);
  const restoreHost = () => {
    const state = useApp.getState();
    if (savedHost && savedHost !== LOCAL_HOST && !state.focusInput && state.hosts[savedHost]?.inputs[DRAFT]) {
      setDraft({ hostId: savedHost });
    }
  };
  if (mock) {
    for (const { id, name, daemon } of createDemoHosts()) connectHost({ id, name }, daemon);
    restoreHost();
    return;
  }
  connectHost(local);
  const bridge = window.tenon!;
  unwatchHosts = bridge.onHostsChanged(syncHosts);
  void bridge.listHosts().then((hosts) => { syncHosts(hosts); restoreHost(); }, () => toastError(t("connection.hostsFailed")));
}

/** 用户回到窗口时，不等重试间隔到期。 */
export function retryClients(): void {
  for (const { client } of connections.values()) client.retry();
}

function syncHosts(hosts: HostInfo[]): void {
  for (const id of connections.keys()) {
    if (id !== LOCAL_HOST && !hosts.some((host) => host.id === id)) detachHost(id);
  }
  for (const host of hosts) connectHost(host);
}

function detachHost(hostId: string): void {
  flushInputs();
  connections.get(hostId)?.cache.stop(true);
  connections.get(hostId)?.client.stop();
  clearAttachments(hostId);
  connections.delete(hostId);
  clearHostSessions(hostId, true);
  forgetHost(hostId);
}

function clearHostSessions(hostId: string, remove: boolean) {
  const dropped = new Set(Object.values(useApp.getState().sessions).filter(slice => slice.hostId === hostId).map(slice => slice.id));
  dropUsageSessions(dropped);
  useApp.setState((state) => {
    const hosts = { ...state.hosts };
    if (remove) delete hosts[hostId];
    else hosts[hostId] = { ...hosts[hostId]!, projects: [], activities: {}, catalog: undefined, agentTexts: {}, avatars: {}, cachedAgents: [] };
    const sessions = { ...state.sessions };
    const nextConfig = { ...state.nextConfig };
    const handoffs = { ...state.handoffs };
    for (const slice of Object.values(sessions)) {
      if (slice.hostId === hostId) {
        delete sessions[slice.id];
        delete nextConfig[slice.id];
        delete handoffs[slice.id];
      }
    }
    return {
      hosts, sessions, nextConfig, handoffs, sessionOrder: state.sessionOrder.filter((id) => sessions[id]),
      ...(state.selectedId && !sessions[state.selectedId] ? { selectedId: null, ...(state.page === "superAgent" && { page: undefined }) } : {}),
      ...(state.draft.hostId === hostId ? { draft: defaultDraft(hosts.local) } : {}),
    };
  });
}

function connectHost(info: HostInfo, demo?: MockDaemon): void {
  const { id: hostId } = info;
  if (connections.has(hostId)) return;
  if (hostId !== LOCAL_HOST) {
    useApp.setState((state) => ({ hosts: { ...state.hosts, [hostId]: createHost(info) } }));
  }
  const c: ProtocolClient = new ProtocolClient({
    hostId,
    routes: demo || hostId === LOCAL_HOST || isWsl(hostId) ? undefined : ROUTES,
    open: demo ? demo.open : (handlers, route) => openPortTransport(hostId, handlers, route),
    onDevice: ({ id, name, icon }) => {
      writeStored("device", hostId, { deviceId: id, name, icon });
      updateHost(hostId, { deviceId: id, name, icon });
    },
    onRuntimes: (update) => {
      updateHost(hostId, (host) => ({
        runtimesLoaded: update.type === "ListRuntimesResult" || host.runtimesLoaded,
        runtimes: update.type === "ListRuntimesResult" ? update.runtimes
          : host.runtimes.some((runtime) => runtime.id === update.runtime.id)
            ? host.runtimes.map((runtime) => runtime.id === update.runtime.id ? update.runtime : runtime)
            : [...host.runtimes, update.runtime],
      }));
      connection.cache.schedule();
      checkDraft(hostId);
    },
    onPartners: (partners) => updateHost(hostId, { partners }),
    onPeer: (peer) => updateHost(hostId, (host) => ({ peers: putPeer(host.peers, peer) })),
    onNote: update => applyNoteUpdate(hostId, update),
    onTodo: update => applyTodoUpdate(hostId, update),
    onArtifact: update => applyArtifactUpdate(hostId, update),
    onPlugins: (update) => {
      updateHost(hostId, host => {
        const plugins = applyPlugins(host.plugins, update);
        const pluginsLoaded = update.type === "PluginList" || host.pluginsLoaded;
        return { plugins, cachedAgents: undefined, pluginsLoaded,
          ...(pluginsLoaded && !todosOnline({ ...host, plugins, pluginsLoaded }) && { todos: undefined, notes: undefined, noteDetails: undefined,
            todoStatus: undefined, todoUpdates: undefined, noteStatus: undefined, noteUpdates: undefined }),
          ...(!artifactsEnabled({ ...host, plugins }) && { artifacts: undefined, artifactStatus: undefined, removedArtifacts: undefined }) };
      });
      syncWorkbench(hostId);
      // 重连时订阅可能比插件目录先就绪。
      for (const [id, box] of Object.entries(useApp.getState().hosts[hostId]!.outbox)) {
        if (box.items.some(item => item.mentions.some(m => m.resource))) pump(id);
      }
      connection.cache.schedule();
    },
    onPluginView: (change) => void loadPluginView(hostId, change),
    onListChanged: (list) => void connection[list]().catch((error) => {
      if (active(c)) toastError(t("error.listSessions"), errorText(error));
    }),
    onSessionsDeleted: (sessionIds) => applyDeletedSessions(hostId, sessionIds),
    onActivity: (activity, notices) => {
      const { sessionId, text, waitingCount } = activity;
      const state = useApp.getState();
      const slice = state.sessions[sessionId];
      if (c.onDemand || c.relayTier === "ordinary") {
        // 新会话的提示可能早于目录返回，先按主机保留，拿到目录、追平正文后再核对。
        if (notices?.length && useShell.getState().notifications && !slice?.session?.archived) {
          const fresh = notices.filter(n => n.seq > (slice?.cursor ?? 0));
          if (fresh.length) connection.notices.set(sessionId, [...connection.notices.get(sessionId) ?? [], ...fresh]);
        }
        if (slice?.hostId !== hostId || !state.sessionOrder.includes(sessionId)) return;
        updateHost(hostId, host => ({ activities: { ...host.activities, [sessionId]: activity } }));
        connection.cache.schedule();
        if (waitingCount || c.onDemand && (activity.status === "running" || connection.notices.has(sessionId))) follow(sessionId);
      }
      // 每个会话的状态变化都会推送，只有 Domo 带文字。
      const texts = useApp.getState().hosts[hostId]!.agentTexts;
      if (texts[sessionId] === text) return;
      const { [sessionId]: _, ...others } = texts;
      updateHost(hostId, { agentTexts: text === undefined ? others : { ...others, [sessionId]: text } });
    },
    onRoutes: isWsl(hostId) ? undefined : (routes) => void window.tenon!.saveRoutes(hostId, routes, c.route === "direct").then((moved) => {
      if (!moved || !active(c)) return;
      c.retry(true);
      void connection.syncPeer();
    }, (error) => toastError(t("error.saveRoutes"), errorText(error))),
    onStatus: (status, detail) => {
      // 只是换了途径时没有断线，请求和关联照常进行，只有按连接订阅的列表要重新读取。
      const switched = status === "open" && useApp.getState().hosts[hostId]?.connection.status === "open";
      const ordinary = c.relayTier === "ordinary";
      const changed = ordinary !== (useApp.getState().hosts[hostId]?.relayTier === "ordinary");
      if (status === "open" && changed) {
        // 旧档位的游标不能恢复省略内容。保留侧栏、草稿和本机发送队列，重新取可见历史。
        const sessions = { ...useApp.getState().sessions };
        for (const slice of Object.values(sessions)) {
          if (slice.hostId === hostId) sessions[slice.id] = { ...emptySlice(slice.id, hostId), session: slice.session, stream: "listed" };
        }
        connection.notices.clear();
        dropUsageSessions(new Set(Object.keys(sessions).filter(id => sessions[id]!.hostId === hostId)));
        useApp.setState({ sessions });
      } else if (switched) {
        for (const slice of Object.values(useApp.getState().sessions)) {
          if (slice.hostId === hostId && slice.stream === "live") updateSlice(slice.id, s => ({ ...s, stream: "listed" }));
        }
      }
      // 断线保留只读摘要。撤销配对或切到没有插件的连接时清空。
      updateHost(hostId, {
        route: c.route, daemon: status === "open" ? c.daemon : undefined,
        artifactStatus: undefined, todoStatus: undefined, todoUpdates: undefined, noteStatus: undefined, noteUpdates: undefined,
        ...(!switched && { connection: { status, detail, revoked: c.revoked, failed: c.failed, failure: c.failure } }),
        ...(status === "open" && { pluginsLoaded: false, features: c.features, relayTier: c.relayTier, ...(ordinary && { remoteRuntimes: [] }) }),
        ...((c.revoked || status === "open" && (ordinary || !c.features.plugins)) &&
          { artifacts: undefined, removedArtifacts: undefined, todos: undefined, notes: undefined, noteDetails: undefined, plugins: [] }),
      });
      if (status !== "open") {
        connection.notices.clear();
        if (c.revoked) {
          const title = t("connection.rejected", { name: useApp.getState().hosts[hostId]!.name });
          toastError(detail ? `${title} · ${detail}` : title);
          connection.cache.stop(true);
          connection.cache = new ChatCache(hostId);
          connection.readers.clear();
          for (const slice of Object.values(useApp.getState().sessions)) if (slice.hostId === hostId) c.unsubscribe(slice.id);
          clearHostSessions(hostId, false);
          return;
        }
        const sessions = { ...useApp.getState().sessions };
        for (const slice of Object.values(sessions)) {
          if (slice.hostId === hostId && slice.stream) sessions[slice.id] = { ...slice, stream: undefined };
        }
        useApp.setState({ sessions });
        return;
      }
      if (changed) {
        const { selectedId, sessions } = useApp.getState();
        if (selectedId && sessions[selectedId]?.hostId === hostId) follow(selectedId);
      }
      if ((!switched || changed) && c.features.attachments) resumeUploads(hostId);
      if (hostId !== LOCAL_HOST && !isWsl(hostId)) void syncUpdates(hostId);
      void refresh(connection);
      if (hostId === LOCAL_HOST) {
        void getLanStatus().catch((error) => {
          if (active(c)) toastError(t("error.lanStatus"), errorText(error));
        });
        if (c.features.peerBinding) void loadPeers();
      }
      if (c.features.plugins) {
        void loadPlugins(hostId);
        for (const { ref } of connection.views.values()) void loadPluginView(hostId, ref, true);
      }
      if (c.features.partners) void loadPartners(hostId);
      if (c.features.remoteRun) void loadRemoteRuntimes(hostId);
      if (hostId === LOCAL_HOST) {
        for (const remote of connections.values()) void remote.syncPeer();
      } else void connection.syncPeer();
    },
  });
  const connection: Connection = {
    client: c, demo, inFlight: new Set(), views: new Map(), cache: new ChatCache(hostId), notices: new Map(), readers: new Map(),
    projects: coalesce(() => loadProjects(c)), sessions: coalesce(() => loadSessions(c)),
    remoteRuntimes: coalesce(() => readRemoteRuntimes(c)),
    syncPeer: coalesce(() => syncPeer(c)),
  };
  connections.set(hostId, connection);
  void connection.cache.catalog().then(saved => {
    if (!saved || !active(c) || c.revoked) return;
    const host = useApp.getState().hosts[hostId]!;
    // 网络可能先返回。迟到的缓存不能覆盖新目录、也不能触发项目清理或改动草稿。
    if (host.catalog || host.connection.status === "open" && saved.ordinary !== (host.relayTier === "ordinary")) return;
    const current = useApp.getState().sessions;
    if (saved.sessions.some(s => current[s.id])) return;
    updateHost(hostId, {
      catalog: "cached", activities: saved.activities, cachedAgents: host.plugins.length ? undefined : saved.agents,
      agentTexts: Object.fromEntries(Object.values(saved.activities ?? {}).flatMap(a => a.text ? [[a.sessionId, a.text]] : [])),
      ...(!host.projectsLoaded && { projects: saved.projects }),
      ...(!host.runtimesLoaded && { runtimes: saved.runtimes }),
      ...(host.connection.status !== "open" && saved.ordinary && { relayTier: "ordinary" as const }),
    });
    saveSessions(hostId, saved.sessions, "list");
    restoreSelection(hostId);
  });
  c.start();
}

export async function getLanStatus() {
  const lanStatus = await clientFor(LOCAL_HOST).request({ type: "GetLanStatus" });
  updateHost(LOCAL_HOST, { lanStatus });
  return lanStatus;
}

export async function setLanEnabled(enabled: boolean) {
  const lanStatus = await clientFor(LOCAL_HOST).request({ type: "SetLanEnabled", enabled });
  updateHost(LOCAL_HOST, { lanStatus });
  return lanStatus;
}

export const getDirectAssist = () => clientFor(LOCAL_HOST).request({ type: "GetDirectAssist" });
export const setDirectAssist = (enabled: boolean) => clientFor(LOCAL_HOST).request({ type: "SetDirectAssist", enabled });

export async function getRelayStatus() {
  const relayStatus = await clientFor(LOCAL_HOST).request({ type: "GetRelayStatus" });
  updateHost(LOCAL_HOST, { relayStatus });
  return relayStatus;
}

/** 省略的字段沿用后台服务已保存的值。访问令牌只随命令发出，结果里没有。 */
export async function setRelay(change: Omit<SetRelay, "type">) {
  const relayStatus = await clientFor(LOCAL_HOST).request({ type: "SetRelay", ...change });
  updateHost(LOCAL_HOST, { relayStatus });
  return relayStatus;
}

export const createPairingOffer = (crossNetwork?: boolean) =>
  clientFor(LOCAL_HOST).request({ type: "CreatePairingOffer", ...(crossNetwork !== undefined && { crossNetwork }) });
export const exportRelayKey = () => clientFor(LOCAL_HOST).request({ type: "ExportRelayKey" });

export async function listTrustedClients() {
  const { clients } = await clientFor(LOCAL_HOST).request({ type: "ListTrustedClients" });
  updateHost(LOCAL_HOST, { trustedClients: clients });
  return clients;
}

export async function revokeTrustedClient(clientId: string): Promise<void> {
  await clientFor(LOCAL_HOST).request({ type: "RevokeTrustedClient", clientId });
  await listTrustedClients();
  if (useApp.getState().hosts.local.features.peerBinding) await loadPeers();
}

export async function getAssistSettings(hostId: string) {
  const assistSettings = await clientFor(hostId).request({ type: "GetAssistSettings" });
  updateHost(hostId, { assistSettings });
  return assistSettings;
}

export async function setAssistSettings(hostId: string, change: Omit<SetAssistSettings, "type">) {
  const command = { type: "SetAssistSettings", ...change } as const;
  // 指定模型时必须选齐 Runtime 和模型，格式错误的帧会使 daemon 断开连接。
  decodeCommand(command);
  const assistSettings = await clientFor(hostId).request(command);
  updateHost(hostId, { assistSettings });
  return assistSettings;
}

export async function getInstructionSettings(hostId: string): Promise<void> {
  const instructionSettings = await clientFor(hostId).request({ type: "GetInstructionSettings" });
  updateHost(hostId, { instructionSettings });
}

export async function setInstructionSettings(hostId: string, change: Omit<SetInstructionSettings, "type">): Promise<void> {
  const instructionSettings = await clientFor(hostId).request({ type: "SetInstructionSettings", ...change });
  updateHost(hostId, { instructionSettings });
}

export async function getProxySettings(hostId: string): Promise<void> {
  const { system } = await clientFor(hostId).request({ type: "GetProxySettings" });
  updateHost(hostId, { systemProxy: system });
}

export async function setProxySettings(hostId: string, enabled: boolean): Promise<void> {
  const { system } = await clientFor(hostId).request({ type: "SetProxySettings", system: enabled });
  updateHost(hostId, { systemProxy: system });
}

/** 搭档的列表都经 onPartners 按收帧顺序写入。 */
async function loadPartners(hostId: string): Promise<void> {
  const c = clientFor(hostId);
  try {
    await c.request({ type: "ListPartners" });
  } catch (error) {
    if (active(c)) toastError(t("partner.readFailed"), errorText(error));
  }
}

export const savePartner = (hostId: string, partner: Partner) => clientFor(hostId).request({ type: "SavePartner", partner });
export const removePartner = (hostId: string, partnerId: string) => clientFor(hostId).request({ type: "RemovePartner", partnerId });

export function simulateDisconnect(hostId: string = LOCAL_HOST): void {
  connections.get(hostId)?.demo?.dropConnections();
}

export function setMockOnline(hostId: string, online: boolean): void {
  connections.get(hostId)?.demo?.setOnline(online);
}

/** 只有真实在线的摘要才决定后台要开的流。旧端仍保留全部订阅。 */
function needsStream(state: AppState, connection: Connection, id: string) {
  const { client, readers, notices } = connection;
  const host = state.hosts[client.hostId]!;
  const activity = host.activities?.[id];
  return (!client.onDemand && host.relayTier !== "ordinary") || state.selectedId === id || readers.has(id) ||
    notices.has(id) || !!host.outbox[id]?.items.length || !!activity?.waitingCount || (client.onDemand && activity?.status === "running");
}

function follow(id: string, again = false): void {
  const connection = sessionConnection(id);
  const { client: c, cache } = connection;
  if (!again && c.cursorOf(id) !== undefined) return;
  const state = useApp.getState();
  const initial = state.sessions[id]!;
  const host = state.hosts[c.hostId]!;
  if (!initial.cursor && initial.session && !initial.session.archived && cache.restore(id, () => {
    if (active(c) && needsStream(useApp.getState(), connection, id)) follow(id, again);
  })) return;
  if (host.catalog === "cached" || c.revoked) return;
  let changed = false;
  c.subscribe(
    id,
    {
      onEvent: (event, isLive) => {
        const before = useApp.getState().sessions[id];
        // 列表重算工作区，轮次开始/结束还会更新会话时间。旧实体里没有这些变化。
        if (!isLive && before?.stream === "listed" && before.session &&
            (event.type === "SessionCreated" || event.type === "SessionUpdated")) {
          const { workspace, updatedAt } = before.session;
          event = { ...event, session: { ...event.session, workspace, updatedAt } };
        }
        updateSlice(id, (slice) => (isLive ? receiveLive(slice, event, Date.now()) : reduceSession(slice, event)));
        if (isLive && before) {
          notifyLive(before, event);
          const pending = connection.notices.get(id);
          if (pending && pending.every(notice => notice.seq <= event.seq)) connection.notices.delete(id);
        }
        changed = !isLive;
        if (isLive) cache.schedule(id, event.type === "TurnEnded");
        if (event.type === "SessionUpdated") settleConfig(id, before?.session);
        const batch = isLive && event.type === "ItemUpdated" && event.item.type === "questionBatch" ? event.item : undefined;
        if (batch) settleAnswers(id, before?.items[before.index[batch.id]!]);
        const confirmed = !!before?.pendingRequests.length && !useApp.getState().sessions[id]!.pendingRequests.length;
        if (event.type === "TurnEnded" || confirmed || batch) {
          pump(id);
        }
        if (isLive && (event.type === "TurnEnded" || confirmed || batch || event.type === "SessionUpdated" ||
            event.type === "ItemUpdated" && event.item.type === "delegation")) unfollowIdle(id);
      },
      onResync: () => updateSlice(id, slice => ({ ...slice, stream: "listed", loadingHistory: false })),
      onSnapshot: (snapshot) => {
        changed = true;
        const before = useApp.getState().sessions[id]?.session;
        updateSlice(id, (slice) => sliceFromSnapshot(snapshot, slice));
        settleConfig(id, before);
      },
      onLive: () => {
        updateSlice(id, (slice) => ({ ...slice, stream: "live", loadError: undefined }));
        const notices = connection.notices.get(id);
        if (notices?.length) {
          const cursor = useApp.getState().sessions[id]!.cursor;
          const pending = notices.filter(notice => notice.seq > cursor);
          if (pending.length) connection.notices.set(id, pending);
          else connection.notices.delete(id);
          notifyCaughtUp(id, notices);
        }
        if (changed) cache.schedule(id, true);
        changed = false;
        settleAnswers(id);
        pump(id);
        if (c.onDemand) unfollowIdle(id);
      },
      onError: (error) => updateSlice(id, (slice) => ({ ...slice, stream: "failed", loadError: errorText(error) })),
    },
    again ? 0 : initial.cursor,
  );
}

export async function loadEarlier(id: string) {
  const slice = useApp.getState().sessions[id];
  const before = slice?.before;
  if (!before || slice.loadingHistory || !sessionLive(useApp.getState(), id)) return;
  const client = sessionClient(id);
  updateSlice(id, current => ({ ...current, loadingHistory: true, historyFailed: false }));
  try {
    const page = await client.request({ type: "GetSnapshot", sessionId: id, limit: 50, before });
    if (page.before === before || page.sessionId !== id) throw new Error(t("client.badResponse"));
    if (!active(client)) return;
    const current = useApp.getState().sessions[id];
    if (!current?.loadingHistory || current.before !== before) return;
    updateSlice(id, value => prependHistory(value, page));
    connections.get(client.hostId)?.cache.schedule(id, true);
  } catch (error) {
    const current = useApp.getState().sessions[id];
    if (!active(client) || !current?.loadingHistory || current.before !== before) return;
    updateSlice(id, value => ({ ...value, loadingHistory: false, historyFailed: true }));
    if (errorCode(error) === "InvalidCursor") return retryLoad(id);
    if (!sessionOnline(useApp.getState(), id)) return;
    toastError(t("error.listSessions"), errorText(error));
  }
}

/** 历史没读到时重新读取。 */
export function retryLoad(id: string): void {
  updateSlice(id, (slice) => ({ ...slice, stream: slice.session && "listed" }));
  follow(id, true);
}

/** 用命令返回的 Session 更新本地记录，例如无人值守开关。 */
function putSession(id: string, session: Session): void {
  if (session.id !== id) throw new Error(t("client.badResponse"));
  updateSlice(id, (slice) => ({ ...slice, session }));
}

/** 每份目录只覆盖所属电脑。断线保留旧列表，归档后保留已打开的内容。 */
function saveSessions(hostId: string, list: Session[], mode: "list" | "add" | "archived") {
  useApp.setState((state) => {
    const sessions = { ...state.sessions };
    for (const session of list) {
      const previous = sessions[session.id];
      if (previous && previous.hostId !== hostId) throw new Error(t("host.duplicateSession"));
      const stream = previous?.stream ?? (mode !== "add" ? "listed" : undefined);
      sessions[session.id] = { ...(previous ?? emptySlice(session.id, hostId)), session, stream };
    }
    if (mode === "archived") return { sessions };
    const ids = list.map((session) => session.id);
    if (mode === "add") {
      return { sessions, sessionOrder: [...ids, ...state.sessionOrder.filter((id) => !ids.includes(id))] };
    }
    // 重连或重读列表时，只替换该机的那一段，其他电脑的顺序不变。
    const belongs = (id: string) => state.sessions[id]?.hostId === hostId;
    const at = state.sessionOrder.findIndex(belongs);
    const sessionOrder = state.sessionOrder.filter((id) => !belongs(id));
    sessionOrder.splice(at < 0 ? sessionOrder.length : at, 0, ...ids);
    return { sessions, sessionOrder };
  });
  if (mode === "add") for (const session of list) follow(session.id);
}

/** 新对话默认放在第一个项目里，一个都没有时不放进项目。 */
const firstProject = (host: HostState) => host.projects.find((project) => !isScratch(project))?.id ?? (host.projectsLoaded ? null : undefined);

function defaultDraft(host: HostState): Draft {
  return {
    hostId: host.id,
    projectId: firstProject(host),
    ...lastAssistant(host),
    autoRuntime: !host.inputs[DRAFT]?.target?.runtimeId,
    ...host.inputs[DRAFT]?.target,
  };
}

/** 各目录独立返回，只核对已经读到的部分。 */
function checkDraft(hostId: string): void {
  const state = useApp.getState();
  const { draft } = state;
  if (draft.hostId !== hostId || draft.topic) return;
  const host = draftHost(state);
  const change: Partial<Draft> = {};
  if (host.projectsLoaded && draft.projectId !== null && !host.projects.some((project) => project.id === draft.projectId)) {
    if (draft.projectId && host.inputs[DRAFT]) toastError(t("composer.draftProjectGone"));
    // 工作树草稿须等用户重新选项目，不能在别的目录启动。
    if (!draft.worktree) change.projectId = draft.workbenchKey ? null : firstProject(host);
  }
  const ready = host.runtimesLoaded && (!draft.remote || !host.features.remoteRun || host.remoteRuntimesLoaded);
  if (ready && draft.autoRuntime) {
    const { runtimeId, remote } = lastAssistant(host);
    if (runtimeId !== draft.runtimeId || remote?.peerId !== draft.remote?.peerId) Object.assign(change, { runtimeId, remote, autoRuntime: true });
  } else if (ready && !draft.remote && (!draft.runtimeId || !hostRuntime(host, draft.runtimeId))) {
    // 其他电脑上的 Agent 暂时不在时保留选择，由输入框说明并拦住发送，免得误发给别的 Agent。
    if (draft.runtimeId && host.inputs[DRAFT]) toastError(t("composer.draftAssistantGone"));
    Object.assign(change, { remote: undefined, ...lastAssistant(host), autoRuntime: true, config: undefined, unattended: undefined });
  }
  if (Object.keys(change).length) setDraft(change);
}

async function loadProjects(c: ProtocolClient): Promise<void> {
  const { projects } = await c.request({ type: "ListProjects", ...(c.features.sessionManagement ? { subscribe: true } : {}) });
  if (!active(c)) return;
  updateHost(c.hostId, { projects, projectsLoaded: true });
  connections.get(c.hostId)!.cache.schedule();
  alignGroups("projects");
  void loadAvatars(c);
  checkDraft(c.hostId);
}

async function loadSessions(c: ProtocolClient): Promise<void> {
  const { sessions, activities = [] } = await c.request({ type: "ListSessions", ...(c.features.sessionManagement ? { subscribe: true } : {}) });
  if (!active(c)) return;
  const connection = connections.get(c.hostId)!;
  const prior = useApp.getState();
  const listed = new Set(sessions.map(s => s.id));
  const removed = prior.sessionOrder.filter(id => prior.sessions[id]?.hostId === c.hostId && !listed.has(id));
  saveSessions(c.hostId, sessions, "list");
  const summaries = c.onDemand || c.relayTier === "ordinary" ? Object.fromEntries(activities.map(a => [a.sessionId, a])) : undefined;
  updateHost(c.hostId, {
    catalog: "current", activities: summaries,
    agentTexts: Object.fromEntries(activities.flatMap(({ sessionId, text }) => text === undefined ? [] : [[sessionId, text]])),
  });
  if (prior.hosts[c.hostId]?.catalog === "cached" && removed.length) {
    // 离线期间归档或删除的对话不能靠旧目录重新订阅。
    if (prior.selectedId && removed.includes(prior.selectedId)) selectSession(null);
    useApp.setState(state => {
      const remaining = { ...state.sessions };
      for (const id of removed) delete remaining[id];
      return { sessions: remaining };
    });
    dropUsageSessions(new Set(removed));
  }
  for (const id of removed) {
    connection.notices.delete(id);
    if (id !== useApp.getState().selectedId && !connection.readers.has(id)) c.unsubscribe(id);
  }
  connection.cache.reconcile([...listed]);
  restoreSelection(c.hostId);
  const state = useApp.getState();
  for (const id of listed) {
    if (needsStream(state, connection, id)) follow(id);
  }
  // 已归档的分叉原文不在目录内。离线时登记的读者和换档后仍在查看的读者也要恢复。
  for (const id of connection.readers.keys()) if (!listed.has(id)) loadSession(id, c.hostId);
  if (state.selectedId && state.sessions[state.selectedId]?.hostId === c.hostId && !listed.has(state.selectedId)) follow(state.selectedId);
  alignGroups("sessions");
  void loadAvatars(c);
}

/** 读取会话和项目还没有的上传头像，去掉不再使用的。没读到时先显示默认头像，下次读列表时再读。 */
async function loadAvatars(c: ProtocolClient): Promise<void> {
  if (c.relayTier === "ordinary") return;
  const { hosts, sessions } = useApp.getState();
  const used = new Map<string, ReadAvatar | ReadProjectAvatar>();
  for (const { hostId, session } of Object.values(sessions)) {
    const avatar = session?.superAgentSettings?.avatar;
    if (hostId === c.hostId && avatar?.type === "image") used.set(avatar.id, { type: "ReadAvatar", sessionId: session!.id });
  }
  for (const { id: projectId, avatar } of hosts[c.hostId]!.projects) {
    if (avatar?.type === "image") used.set(avatar.id, { type: "ReadProjectAvatar", projectId });
  }
  updateHost(c.hostId, ({ avatars }) => ({ avatars: Object.fromEntries(Object.entries(avatars).filter(([id]) => used.has(id))) }));
  const { inFlight } = connections.get(c.hostId)!;
  await Promise.all([...used].map(async ([id, command]) => {
    if (useApp.getState().hosts[c.hostId]!.avatars[id] || inFlight.has(id)) return;
    inFlight.add(id);
    try {
      // 读取前可能又换了图片，以返回的 ID 为准。
      const image = await c.request(command);
      if (active(c)) updateHost(c.hostId, ({ avatars }) => ({ avatars: { ...avatars, [image.id]: `data:${image.mimeType};base64,${image.data}` } }));
    } catch {
      // 不提示，界面上仍是默认头像。
    } finally {
      inFlight.delete(id);
    }
  }));
}

async function refresh({ client: c, projects, sessions }: Connection): Promise<void> {
  try {
    await Promise.all([projects(), sessions(), c.request({ type: "ListRuntimes", subscribe: true })]);
  } catch (error) {
    if (active(c)) toastError(t("error.listSessions"), errorText(error));
  }
}

/** 活动轮次和排队中的消息仍需接收审批、结束事件及回执。 */
function unfollowIdle(id: string) {
  const { hosts, sessions, selectedId } = useApp.getState();
  const slice = sessions[id];
  if (!slice || selectedId === id || slice.activeTurnId || slice.sending || slice.pendingRequests.length || slice.openBatch) return;
  const host = hosts[slice.hostId];
  const connection = connections.get(slice.hostId);
  if (!host || !connection || (host.relayTier !== "ordinary" && !connection.client.onDemand) ||
      host.outbox[id]?.items.length || connection.readers.has(id) || connection.notices.has(id)) return;
  if (host.relayTier === "ordinary" && hasBackgroundWork(slice)) return;
  if (slice.stream !== "live" && needsStream(useApp.getState(), connection, id)) return;
  connection.client.unsubscribe(id);
  updateSlice(id, current => ({ ...current, stream: "listed" }));
}

export function selectSession(id: string | null, requestId?: string, keepPosition = false): void {
  // 从详情返回时让消息流恢复离开前的位置。直接点侧栏仍定位到待答的提问卡。
  const batch = id && !keepPosition && askedBatch(useApp.getState(), id);
  const reveal = id && batch ? { sessionId: id, find: (item: SessionItem) => item.id === batch } : undefined;
  selectView(id, { requestId, reveal });
}

/** 会话和目标页一次切换。经过中间的对话页会让浏览记录多记一次跳转。 */
function selectView(id: string | null, { requestId, reveal, page }: Pick<AppState, "requestId" | "reveal" | "page">) {
  const slice = id ? useApp.getState().sessions[id] : undefined;
  if (id && !slice) return toastError(t("error.noClient"));
  const { selectedId } = useApp.getState();
  if (slice) follow(slice.id);
  useApp.setState({ selectedId: id, requestId, page, reveal });
  if (selectedId && selectedId !== id) {
    const previous = useApp.getState().sessions[selectedId];
    if (previous) connections.get(previous.hostId)?.cache.flush();
    unfollowIdle(selectedId);
  }
}

export function openWorkbenchChat(chat: WorkbenchSession) {
  const host = deviceHost(useApp.getState().hosts, chat.deviceId);
  if (host?.connection.status !== "open") {
    toastError(t("workbench.connect", { name: deviceName(useApp.getState().hosts, chat.deviceId) }));
    return;
  }
  openSession(chat.sessionId, host.id);
}

/** 跳到指定会话。 */
export function openSession(id: string, hostId?: string, itemId?: string): void {
  if (!loadSession(id, hostId)) return;
  const { sessions, selectedId } = useApp.getState();
  const returning = !itemId && !!selectedId && sessions[selectedId]?.session?.parentSessionId === id;
  selectSession(id, itemId, returning);
}

/** 订阅一个对话，不打开它。不在列表里的（例如已归档的）先建一份空的。读不了时提示并返回 false。 */
export function loadSession(id: string, hostId?: string): boolean {
  const state = useApp.getState();
  const slice = state.sessions[id];
  if (slice && hostId && slice.hostId !== hostId) {
    toastError(t("host.duplicateSession"));
    return false;
  }
  if (!slice) {
    if (!hostId || !state.hosts[hostId]) {
      toastError(t("error.noClient"));
      return false;
    }
    useApp.setState({ sessions: { ...state.sessions, [id]: emptySlice(id, hostId) } });
  }
  follow(id);
  return true;
}

/** 分叉和悬停预览只在组件可见时保留订阅。 */
export function watchSession(id: string, hostId: string) {
  const connection = connections.get(hostId);
  if (!connection) return;
  const { readers } = connection;
  readers.set(id, (readers.get(id) ?? 0) + 1);
  loadSession(id, hostId);
  return () => {
    const left = (readers.get(id) ?? 1) - 1;
    if (left) readers.set(id, left);
    else readers.delete(id);
    if (active(connection.client)) unfollowIdle(id);
  };
}

// —— 任务整理和项目 ——

async function updateSession(change: Omit<UpdateSession, "type">): Promise<void> {
  const c = sessionClient(change.sessionId);
  const session = await c.request({ type: "UpdateSession", ...change });
  if (!active(c)) return;
  putSession(change.sessionId, session);
  for (const { path, reason } of session.workspaceNotices ?? []) {
    toastManager.add({ title: t(`task.workspace.${reason}`), description: path });
  }
}

/** 改成了返回 true，失败时已经提示。 */
async function changeSessions(ids: string[], change: Omit<UpdateSession, "type" | "sessionId">): Promise<boolean> {
  try {
    await Promise.all(ids.map((sessionId) => updateSession({ sessionId, ...change })));
    return true;
  } catch (error) {
    toastError(t("task.updateFailed"), errorText(error));
    return false;
  }
}

const titlesOf = (ids: string[]) => joinList(ids.map((id) => titleOf(useApp.getState().sessions[id]?.session)));

/** 带撤销的提示。 */
function toastUndo(title: string, ids: string[], undo: () => void): void {
  const toast = toastManager.add({
    title, description: titlesOf(ids),
    actionProps: { children: t("task.undo"), onClick: () => { toastManager.close(toast); undo(); } },
  });
}

/** 单条和“全部已读”共用。只处理传入的行，不展开子对话。 */
export async function markSessionsRead(rows: readonly { id: string }[]): Promise<void> {
  const state = useApp.getState();
  const results = await Promise.all(rows.map(async ({ id }) => {
    const host = sessionHost(state, id);
    const slice = readSlice(state, id);
    if (!host || !slice?.session || !sessionOnline(state, id)) return;
    const { session, lastTurn } = slice;
    const sync = syncsRead(host);
    const due = reminderOf(state, id) === "due";
    const reviewing = state.reviewing === id;
    const before = sync ? session.readSeq : host.readSeq[id];
    const seq = lastTurn?.seq ?? 0;
    const advance = seq > (before ?? 0);
    if (!advance && !due && !reviewing) return;
    const remote = sync && advance;
    if ((remote || due) && !await changeSessions([id], {
      ...(remote && { readSeq: seq }), ...(due && { snoozedUntil: null }),
    })) return;
    if (!sync && advance) setLocalRead(host.id, id, seq);
    if (useApp.getState().reviewing === id) useApp.setState({ reviewing: undefined });

    return { id, undo: async () => {
      const latest = useApp.getState();
      const chat = latest.sessions[id]?.session;
      if (!chat || !latest.sessionOrder.includes(id)) return;
      // 只撤销这次写入且之后没变的字段，保留其他设备的新进度和提醒。
      const resetRead = remote && chat.readSeq === seq;
      const remind = due && chat.snoozedUntil === undefined;
      if ((resetRead || remind) && !await changeSessions([id], {
        ...(resetRead && { readSeq: before ?? null }), ...(remind && { snoozedUntil: session.snoozedUntil }),
      })) return;
      const current = useApp.getState();
      if (!sync && advance && current.hosts[host.id]?.readSeq[id] === seq) setLocalRead(host.id, id, before);
      if (reviewing && current.selectedId === id && !current.page) useApp.setState({ reviewing: id });
    } };
  }));
  const done = results.filter(item => item !== undefined);
  if (done.length) toastUndo(t("task.markedRead", { count: done.length }), done.map(item => item.id), () => done.forEach(item => void item.undo()));
}

export const renameSession = (id: string, title: string) => changeSessions([id], { title });

/** 三种置顶同一时间只有一种，null 取消。旧 daemon 只有全局置顶，用 pinned 读写。 */
export async function setPin(ids: string[], scope: PinScope | null): Promise<void> {
  const done = await Promise.all(ids.map((id) => changeSessions([id], sessionHost(useApp.getState(), id)?.features.sessionOrganization ? { pin: scope } : { pinned: scope === "global" })));
  if (done.includes(false)) return;
  if (scope === null) return noteInActivity(t("pin.removed"));
  if (scope === "global") return noteInActivity(t("pin.doneGlobal"));
  const state = useApp.getState();
  const host = sessionHost(state, ids[0]!)!;
  noteInActivity(t("pin.done", { name: scope === "device" ? host.name : folderOf(host.projects, sessionProject(state, ids[0]!)!).name }), true);
}

/** 状态视图里不显示分组、机器置顶和项目置顶，改完用提示说明结果，elsewhere 时补一句去哪里看。 */
function noteInActivity(title: string, elsewhere = false): void {
  if (useShell.getState().activity) toastManager.add({ title, ...(elsewhere && { description: t("activity.seeFolders") }) });
}

/** 设置稍后提醒，null 取消。 */
export const snooze = (ids: string[], until: number | null) => changeSessions(ids, { snoozedUntil: until });

/** 用户设置稍后提醒：对话会从原位置移走，提示里可以撤销，恢复成原来的提醒时间。 */
export async function snoozeWithUndo(ids: string[], until: number): Promise<void> {
  const { sessions, now } = useApp.getState();
  const before = ids.map((id) => sessions[id]?.session?.snoozedUntil ?? null);
  if (await snooze(ids, until)) toastUndo(t("snooze.done", { when: whenText(until, now) }), ids, () => ids.forEach((id, index) => void snooze([id], before[index]!)));
}

export async function setChatGroup(id: string, group: Group | null): Promise<void> {
  if (await changeSessions([id], { group })) noteInActivity(group ? t("group.joined", { name: group.name }) : t("group.left"), !!group);
}

/** 对话分组里能修改的成员，可能在几台电脑上。 */
export const groupMembers = (state: AppState, groupId: string) =>
  groupedChats(state).filter((chat) => chat.groupId === groupId && sessionOnline(state, chat.id)).map(({ id }) => id);

/** 项目离开原来的分组时，要退出跨项目对话分组的对话。离线的电脑改不了，那里的保持原样。 */
export function chatsLeaving(state: AppState, move: ProjectMove): GroupedChat[] {
  const folders = Object.values(state.hosts).filter(({ connection }) => connection.status === "open").flatMap(({ id, projects }) => projects.flatMap((project) => {
    const leaving = "dissolve" in move ? project.group?.id === move.dissolve
      : id === move.hostId && move.projectIds.includes(project.id) && project.group && project.group.id !== move.group?.id;
    return leaving ? chatPlace(id, projects, project.id).folder : [];
  }));
  return leavingChats(groupedChats(state), new Set(folders));
}

/** 先让对话退出，再改项目分组。 */
export async function moveProjects(move: ProjectMove): Promise<void> {
  try {
    await Promise.all(chatsLeaving(useApp.getState(), move).map(({ id }) => updateSession({ sessionId: id, group: null })));
    if ("dissolve" in move) await sendGroup("projects", move.dissolve, null);
    else await Promise.all(move.projectIds.map((id) => updateDisplay(move.hostId, id, { group: move.group })));
  } catch (error) {
    toastError(t("group.updateFailed"), errorText(error));
  }
}

/** 发给每一台已连接的电脑，那里的成员可能都已归档或移除。 */
async function sendGroup(list: UpdateGroup["list"], groupId: string, name: string | null): Promise<void> {
  const clients = [...connections.values()].map(({ client }) => client)
    .filter((c) => c.features.sessionOrganization && useApp.getState().hosts[c.hostId]?.connection.status === "open");
  await Promise.all(clients.map((c) => c.request({ type: "UpdateGroup", list, groupId, name })));
}

/** 改分组的名字。name 为 null 时解散对话分组，解散项目分组见 moveProjects。 */
export const updateGroup = (list: UpdateGroup["list"], groupId: string, name: string | null) =>
  sendGroup(list, groupId, name).catch((error) => toastError(t("group.updateFailed"), errorText(error)));

/** 改名时离线的电脑还是旧名字，读到后改正。没改成时下次读取列表再试。 */
function alignGroups(list: UpdateGroup["list"]): void {
  const state = useApp.getState();
  for (const { id, name, outdated } of savedGroups(state, list, true)) {
    for (const hostId of outdated) {
      const host = state.hosts[hostId]!;
      if (host.connection.status !== "open" || !host.features.sessionOrganization) continue;
      clientFor(hostId).request({ type: "UpdateGroup", list, groupId: id, name }).catch(() => {});
    }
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

/** 归档可直接处理的会话，返回要确认停止后台命令的归档目标 ID（可能是命令所在会话的上级）。 */
export function tryArchiveSessions(ids: string[]): Promise<string[]> {
  return archive(ids, false);
}

/** 只传入用户已确认的归档目标。 */
export async function confirmArchiveSessions(ids: string[]): Promise<void> {
  await archive(ids, true);
}

/** 归档的各个入口都走这里。还有后台命令在跑的先问用户，见 ConfirmArchive。 */
export async function archiveSessions(ids: string[]): Promise<void> {
  const archiving = await tryArchiveSessions(ids);
  if (archiving.length) useShell.setState({ archiving });
}

async function archive(ids: string[], stopBackground: boolean): Promise<string[]> {
  const results = await Promise.allSettled(ids.map((sessionId) =>
    updateSession({ sessionId, archived: true, ...(stopBackground && { stopBackground }) })));
  const pending: string[] = [];
  let failed: unknown;
  results.forEach((result, index) => {
    if (result.status !== "rejected") return;
    if (!stopBackground && errorCode(result.reason) === "BackgroundRunning") pending.push(ids[index]!);
    else failed ??= result.reason;
  });
  if (failed) toastError(t("task.archiveFailed"), errorCode(failed) === "SessionBusy" ? t("task.archiveBusy") : errorText(failed));
  const { selectedId, sessions, draft } = useApp.getState();
  const done = ids.filter((id, index) => results[index]!.status === "fulfilled" && sessions[id]);
  if (!done.length) return pending;
  const opened = selectedId && done.some((id) => withinTask((item) => sessions[item]?.session, selectedId, id)) ? selectedId : undefined;
  if (opened || done.includes(draft.topic?.mainId ?? "")) newDraft();
  toastUndo(t("task.archived"), done, async () => {
    const restored = await Promise.all(done.map(restoreSession));
    if (restored.includes(false)) return;
    // 撤销期间没有去别处时，回到原来打开的任务。
    const { selectedId: now, page } = useApp.getState();
    if (opened && now === null && !page) openSession(opened);
  });
  return pending;
}

/** 按需汇总已连接电脑的归档任务。 */
export async function loadArchived(hostId: string) {
  const c = clientFor(hostId);
  const { sessions } = await c.request({ type: "ListSessions", includeArchived: true });
  if (!active(c)) return [];
  const archived = sessions.filter(session => session.archived);
  saveSessions(hostId, archived, "archived");
  return archived.filter(session => session.kind !== "subagent");
}

export async function listArchived(): Promise<Session[]> {
  const lists = await Promise.all([...connections.values()].map(async ({ client: c }) => {
    if (!c.features.sessionManagement) return [];
    try {
      return await loadArchived(c.hostId);
    } catch (error) {
      if (active(c)) toastError(t("error.listSessions"), errorText(error));
      return [];
    }
  }));
  const activity = (session: Session) => session.updatedAt ?? session.createdAt ?? 0;
  return lists.flat().sort((a, b) => activity(b) - activity(a));
}

/** 在一台电脑上搜用户和 Agent 说过的话，signal 中止时让它停下。 */
export const searchMessages = async (hostId: string, search: Omit<SearchMessages, "type">, signal: AbortSignal) =>
  clientFor(hostId).request({ type: "SearchMessages", ...search }, undefined, signal);

export const listImportableSessions = async (hostId: string, projectId: string, signal: AbortSignal) =>
  clientFor(hostId).request({ type: "ListImportableSessions", projectId }, undefined, signal);

export async function importSession(hostId: string, projectId: string, { runtimeId, nativeSessionId }: ImportableSession) {
  const c = clientFor(hostId);
  const session = await c.request({ type: "ImportSession", projectId, runtimeId, nativeSessionId });
  if (!active(c)) throw new Error(t("client.notConnected"));
  saveSessions(hostId, [session], "add");
  return session;
}

export const createDirectory = (hostId: string, parent: string, name: string) =>
  clientFor(hostId).request({ type: "CreateDirectory", parent, name });

export const previewProject = (hostId: string, path: string, signal?: AbortSignal) =>
  clientFor(hostId).request({ type: "PreviewProject", path }, undefined, signal);

export const listDirectory = (hostId: string, path?: string) =>
  clientFor(hostId).request({ type: "ListDirectory", path });

/** 目录由目标电脑解析，远端绝不打开本机文件选择器。 */
export async function addProject(hostId: string, path: string, settings?: ProjectSettings) {
  const c = clientFor(hostId);
  const project = await c.request({ type: "AddProject", path, ...(settings && { settings }) });
  if (!active(c)) throw new Error(t("client.notConnected"));
  updateHost(hostId, (host) => ({
    projects: host.projects.some((item) => item.id === project.id) ? host.projects : [...host.projects, project],
  }));
  const { selectedId, page, draft } = useApp.getState();
  if (selectedId || page || draft.hostId !== hostId || draft.topic) newDraft({ hostId, projectId: project.id });
  else setDraft({ projectId: project.id });
  return project;
}

/** 改电脑的名称和图标，带 projectId 时改它上面的项目，项目还能改分组。省略的项不变，null 恢复默认。 */
export async function updateDisplay(hostId: string, projectId: string | undefined, change: Omit<UpdateProject, "type" | "projectId">): Promise<void> {
  const c = clientFor(hostId);
  if (!projectId) {
    // 新内容经 onDevice 按收帧顺序写入。
    await c.request({ type: "UpdateDevice", ...change });
    return;
  }
  const project = await c.request({ type: "UpdateProject", projectId, ...change });
  keepImage(c.hostId, change.avatar, project.avatar);
  if (active(c)) updateHost(hostId, (host) => ({ projects: host.projects.map((item) => (item.id === projectId ? project : item)) }));
}

/** 只取消登记，侧栏随 daemon 的列表更新。正打开着其中的任务时回首页。 */
export async function removeProject(hostId: string, projectId: string): Promise<void> {
  const c = clientFor(hostId);
  await c.request({ type: "RemoveProject", projectId });
  if (!active(c)) return;
  const { selectedId, sessions } = useApp.getState();
  const slice = selectedId ? sessions[selectedId] : undefined;
  if (slice?.hostId === hostId && slice.session?.projectId === projectId) newDraft();
}

// —— 电脑配对与跨机跳转 ——

// 同一台电脑的本机写入按顺序完成。上次失败仍让下一次执行，切换设置页不打断队列。
const peerWrites = new Map<string, Promise<unknown>>();
async function writePeer<T>(peerId: string, write: () => Promise<T>): Promise<T> {
  const next = (peerWrites.get(peerId) ?? Promise.resolve()).then(write, write);
  peerWrites.set(peerId, next);
  try {
    return await next;
  } finally {
    if (peerWrites.get(peerId) === next) peerWrites.delete(peerId);
  }
}

export async function pairHost(link: string): Promise<HostInfo> {
  if (useApp.getState().mock) {
    const host = pairDemoHost(link.trim());
    if (!connections.has(host.id)) connectHost(host, demoRemote(host.name));
    return host;
  }
  const before = new Set(connections.keys());
  const result = await window.tenon!.pairHost(link);
  if (!result.ok) throw new Error(result.error);
  const { host } = result;
  connectHost(host);
  // 已有的电脑换用新邀请里的地址。已在线时不会再触发连接打开。
  const connection = connections.get(host.id)!;
  if (before.has(host.id)) connection.client.retry(true);
  void connection.syncPeer();
  return host;
}

async function bindPeer(remote: ProtocolClient, identity: PeerIdentity) {
  const binding = await remote.request({
    type: "BindDelegationPeer", daemonPublicKey: identity.peerId, name: identity.name, deviceId: identity.deviceId,
  });
  if (binding.peerId !== identity.peerId) {
    throw new RequestError({ type: "CommandError", code: "PeerIdentityMismatch", message: t("error.wrongHost") });
  }
  return binding.pairedClientId;
}

// ListPeers 也包含纯入站来源。旧端没有登记标记时，只有已启用的出站能确认存在。
async function outboundTarget(local: ProtocolClient, id: string) {
  const { peers } = await local.request({ type: "ListPeers" });
  return peers.find(peer => peer.peerId === id && (peer.outboundRegistered ?? peer.outboundEnabled));
}

/** 两端都就绪才继续。断线或窗口退出时保留待办，下一次连接从主进程重新取。 */
async function syncPeer(remote: ProtocolClient) {
  const id = remote.hostId;
  const { hosts, mock } = useApp.getState();
  if (mock || id === LOCAL_HOST || isWsl(id) || !active(remote) ||
      hosts.local.connection.status !== "open" || hosts[id]?.connection.status !== "open") return;
  const local = clientFor(LOCAL_HOST);
  const { peerRelay } = local.features;
  const bridge = window.tenon!;
  // ProtocolClient 跨重连复用。任一端重新握手后，旧回包不能再触发本次邀请的开启动作。
  const current = () => {
    const latest = useApp.getState().hosts;
    return latest.local.connection === hosts.local.connection && latest[id]?.connection === hosts[id]?.connection;
  };
  try {
    const host = await bridge.takePendingPeer(id, peerRelay);
    if (!current()) return;
    // 本机后台服务升级后，或对方推送了直连地址，再接着登记。
    const needsUpgrade = !!host && !peerRelay && !host.addresses.length;
    if (needsUpgrade && !useApp.getState().hosts[id]!.peerNeedsUpgrade) {
      toastError(t("host.peerUpgrade", { name: hosts[id]!.name }), t("host.peerUpgradeDetail"));
    }
    updateHost(id, { peerNeedsUpgrade: needsUpgrade });
    if (!host || needsUpgrade) return;
    let { pairedClientId } = host;
    if (!pairedClientId) {
      const identity = await local.request({ type: "GetPeerIdentity" });
      if (!current()) return;
      pairedClientId = await bindPeer(remote, identity).catch(async error => {
        // 对方明确拒绝时结束这次尝试。断线不代表拒绝，仍要补做。
        if (current() && ["PeerIdentityMismatch", "Forbidden", "PermissionDenied", "PeerUnsupported"].includes(errorCode(error) ?? "")) {
          await bridge.finishPeer(id, host.updateId, peerRelay);
        }
        throw error;
      });
    }
    await writePeer(id, async () => {
      // 等待期间可能已经移除并重新配对，旧连接不再登记。
      if (!current()) return;
      if (host.pairedClientId) {
        const target = await outboundTarget(local, id);
        if (!current()) return;
        if (!target) return bridge.finishPeer(id, host.updateId, peerRelay);
      }
      const peer = await local.request({
        type: "RegisterPeerTarget", peerId: id, deviceId: host.deviceId, name: hosts[id]!.name,
        addresses: host.addresses, ...(peerRelay && host.relay && { relay: host.relay }), pairedClientId,
      });
      if (!current()) return;
      updateHost(LOCAL_HOST, (state) => ({ peers: putPeer(state.peers, peer) }));
      if (host.restoreOutbound && !peer.outboundEnabled) await setPeerEnabled(id, true);
      await bridge.finishPeer(id, host.updateId, peerRelay);
    });
  } catch (error) {
    if (current()) toastError(t("host.bindFailed", { name: hosts[id].name }), errorText(error));
  }
}

/** 等本机在途登记完成再移除。ForgetPeer 同时删除入站授权，有反向绑定时只关出站。 */
export async function removeHost(hostId: string): Promise<void> {
  if (hostId === LOCAL_HOST) throw new Error(t("error.outOfScope"));
  const remote = clientFor(hostId);
  await writePeer(hostId, async () => {
    if (!active(remote)) return;
    if (!useApp.getState().mock) {
      const local = clientFor(LOCAL_HOST);
      const peer = !isWsl(hostId) && local.features.peerBinding && await outboundTarget(local, hostId);
      if (peer) {
        if (!await getPeerGrant(hostId)) await forgetPeer(hostId);
        else if (peer.outboundEnabled) await setPeerEnabled(hostId, false);
      }
      await window.tenon!.removeHost(hostId);
    }
    if (active(remote)) detachHost(hostId);
  });
}

function openAcross(request: ConnectHostRequest): void {
  const state = useApp.getState();
  const id = peerHostId(state, request.hostId);
  if (state.hosts[id]) openSession(request.sessionId, id, request.itemId);
  else useApp.setState({ connectHost: request });
}

/** 打开 hostId 上的会话，或它连接的另一台电脑 peerId 上的会话。那台还没添加时先请用户连接。 */
export function openPeerSession(sessionId: string, hostId: string | undefined, peerId?: string, deviceId?: string, itemId?: string): void {
  if (!peerId) return openSession(sessionId, hostId, itemId);
  const peer = hostId === undefined ? undefined : useApp.getState().hosts[hostId]?.peers.find((item) => item.peerId === peerId);
  openAcross({ hostId: peerId, name: peer?.name ?? deviceId ?? t("panels.otherComputer"), sessionId, itemId, role: "target" });
}

export function openDelegation({ delegation }: DelegationItem): void {
  const { childSessionId: child, targetPeerId, parentSessionId, deviceId } = delegation;
  if (child) openPeerSession(child, sessionHost(useApp.getState(), parentSessionId)?.id, targetPeerId, deviceId);
}

export function openDelegatedFrom(from: DelegatedFrom, hostId?: string): void {
  if (!from.peerId) return openSession(from.sessionId, hostId);
  openAcross({ hostId: from.peerId, name: from.deviceId ?? t("error.originComputer"), sessionId: from.sessionId, role: "source" });
}

/** 打开原对话，定位到分叉处的回复。 */
export function openForkedFrom({ sessionId }: { sessionId: string }, hostId: string, replyId?: string): void {
  openSession(sessionId, hostId);
  if (replyId) useApp.setState({ reveal: { sessionId, find: ({ id }) => id === replyId } });
}

/** 打开对话，定位到搜到的那条消息里的 text。 */
export function openMessage(hostId: string, { sessionId, itemId }: Pick<MessageMatch, "sessionId" | "itemId">, text: string): void {
  openSession(sessionId, hostId);
  useApp.setState({ reveal: { sessionId, find: ({ id }) => id === itemId, text } });
}

export function closeConnectHost(): void {
  useApp.setState({ connectHost: undefined });
}

export async function pairAndOpen(link: string): Promise<string | undefined> {
  const request = useApp.getState().connectHost;
  if (!request) return;
  const host = await pairHost(link);
  closeConnectHost();
  if (host.id === request.hostId) openSession(request.sessionId, host.id, request.itemId);
  else toastError(t("error.wrongHost"), t("error.wrongHostDetail", { connected: host.name, expected: request.name }));
}

export async function cancelDelegation(sessionId: string, delegationId: string): Promise<void> {
  try {
    await sessionClient(sessionId).request({ type: "CancelDelegation", sessionId, delegationId });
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
  const c = clientFor(LOCAL_HOST);
  try {
    const [identity, list] = await Promise.all([
      c.request({ type: "GetPeerIdentity" }),
      c.request({ type: "ListPeers", subscribe: true }),
    ]);
    if (!active(c)) return;
    updateHost(LOCAL_HOST, { peerIdentity: identity, peers: list.peers });
  } catch (error) {
    if (active(c)) toastError(t("error.readPeers"), errorText(error));
  }
}

export async function setPeerEnabled(peerId: string, enabled: boolean): Promise<void> {
  const c = clientFor(LOCAL_HOST);
  const peer = await c.request({ type: "SetPeerEnabled", peerId, enabled });
  if (active(c)) updateHost(LOCAL_HOST, (host) => ({ peers: putPeer(host.peers, peer) }));
}

/** 不是来源机器时返回 null。 */
export async function getPeerGrant(peerId: string): Promise<PeerGrant | null> {
  try {
    return await clientFor(LOCAL_HOST).request({ type: "GetPeerGrant", peerId });
  } catch (error) {
    if (errorCode(error) === "NotFound") return null;
    throw error;
  }
}

export const setPeerGrant = (peerId: string, enabled: boolean): Promise<PeerGrant> => {
  const local = clientFor(LOCAL_HOST);
  return writePeer(peerId, () => local.request({ type: "SetPeerGrant", peerId, enabled }));
};

export async function forgetPeer(peerId: string): Promise<void> {
  const c = clientFor(LOCAL_HOST);
  await c.request({ type: "ForgetPeer", peerId });
  if (!active(c)) return;
  const { peers } = await c.request({ type: "ListPeers" });
  if (active(c)) updateHost(LOCAL_HOST, { peers });
}

// —— 插件：安装和移除只限本机，协商到 builtinPlugins 时可启停其他电脑的内置插件，其余随连接的主机 ——

export async function loadPlugins(hostId: string): Promise<void> {
  const c = clientFor(hostId);
  try {
    // 列表经 onPlugins 按收帧顺序写入。
    await c.request({ type: "ListPlugins", subscribe: true });
  } catch (error) {
    if (active(c)) toastError(t("error.readPlugins"), errorText(error));
  }
}

/** 只读清单和目录内容，不运行插件代码。 */
export const inspectPlugin = (path: string) => clientFor(LOCAL_HOST).request({ type: "InspectPlugin", path });
export const installPlugin = (path: string, digest: string) => clientFor(LOCAL_HOST).request({ type: "InstallPlugin", path, digest });
export function setPluginEnabled(hostId: string, pluginId: string, enabled: boolean) {
  const host = useApp.getState().hosts[hostId];
  const plugin = host?.plugins.find(({ manifest }) => manifest.id === pluginId);
  const bind = host?.features.builtinPlugins && plugin?.builtin && plugin.autoBind !== undefined;
  return clientFor(hostId).request({ type: "SetPluginEnabled", pluginId, enabled, ...(bind && { autoBind: enabled }) });
}

export async function removePlugin(pluginId: string): Promise<void> {
  const c = clientFor(LOCAL_HOST);
  await c.request({ type: "RemovePlugin", pluginId });
  if (active(c)) updateHost(LOCAL_HOST, (host) => ({ plugins: applyPlugins(host.plugins, { type: "PluginUpdated", pluginId }) }));
}

/** 读取插件视图写入 store。首次读取时传 subscribe，之后由 PluginViewChanged 触发。 */
export async function loadPluginView(hostId: string, ref: ViewRef, subscribe?: true): Promise<void> {
  const connection = connections.get(hostId);
  if (!connection) return;
  const c = connection.client;
  const key = viewKey(ref);
  const { pluginId, viewId, sessionId, projectId } = ref;
  const put = (view: HostState["pluginViews"][string]) => {
    if (active(c)) updateHost(hostId, (host) => ({ pluginViews: { ...host.pluginViews, [key]: { ...host.pluginViews[key], error: undefined, ...view } } }));
  };
  try {
    put({ content: (await c.request({ type: "GetPluginView", pluginId, viewId, sessionId, projectId, subscribe })).content });
  } catch (error) {
    // 断线由连接状态说明，重连后会重新读取。
    if (c.features.plugins) put({ error: errorText(error) });
  }
}

/** 显示期间订阅一个视图，返回停止的函数。几处同时显示时共用一份订阅。 */
export function watchPluginView(hostId: string, ref: ViewRef): () => void {
  const connection = connections.get(hostId);
  if (!connection) return () => {};
  const { client, views } = connection;
  const key = viewKey(ref);
  const view = views.get(key) ?? { ref, count: 0 };
  views.set(key, view);
  if (++view.count === 1 && client.features.plugins) void loadPluginView(hostId, ref, true);
  return () => {
    if (--view.count > 0) return;
    views.delete(key);
    if (client.features.plugins) {
      const { pluginId, viewId, sessionId, projectId } = ref;
      client.request({ type: "GetPluginView", pluginId, viewId, sessionId, projectId, subscribe: false }).catch(() => {});
    }
  };
}

export const invokePluginAction = (hostId: string, command: Omit<InvokePluginAction, "type">) =>
  clientFor(hostId).request({ type: "InvokePluginAction", ...command });

/** 整体替换会话绑定的插件，daemon 只在轮次之间接受。 */
export async function setSessionPlugins(sessionId: string, plugins: SessionPlugin[]): Promise<void> {
  putSession(sessionId, await sessionClient(sessionId).request({ type: "SetSessionPlugins", sessionId, plugins }));
}

export function setDraft(change: Partial<Draft>): void {
  const { hosts, draft } = useApp.getState();
  const host = hosts[change.hostId ?? draft.hostId];
  if (!host) throw new Error(t("error.noClient"));
  // 换电脑时恢复它自己的草稿，不把同名 ID 带过去。只有对话分组可以跨电脑。
  const switched = host.id !== draft.hostId;
  const leavingWorkbench = draft.workbenchKey && "workbenchKey" in change && !change.workbenchKey;
  const base = switched || leavingWorkbench ? { ...defaultDraft(host), group: draft.group } : draft;
  const autoRuntime = change.autoRuntime ?? (base.autoRuntime && !("runtimeId" in change || "remote" in change || change.config));
  const next = { ...base, ...change, hostId: host.id, autoRuntime };
  if (base.projectId !== next.projectId) next.worktree = undefined;
  useApp.setState({ draft: next });
  const input = host.inputs[DRAFT];
  if (input && !next.topic && !next.workbenchKey) setInput(DRAFT, input);
  if (switched) checkDraft(host.id);
}

/** 用户在新话题页选过的 Agent、模型和权限。 */
export type TopicChoice = Pick<Draft, "runtimeId" | "remote" | "config">;

/** 离开新话题页时，换回原来的新任务草稿。 */
export const leaveTopic = () => useApp.setState(({ draft }) => draft.topic ? { draft: draft.topic.before } : {});

/** 打开新话题页，Agent、模型和权限先沿用主对话已经生效的。picked 是之前在这一页选过的，还能用就保留。 */
export function newTopic(mainId: string, picked?: TopicChoice): void {
  const state = useApp.getState();
  const { hostId, session } = state.sessions[mainId]!;
  const { runtimeId, remote } = session!;
  // 话题只能沿用主对话所在的那台电脑，主对话换了电脑或 Agent 没了，选过的就不再适用。
  const kept = picked?.runtimeId && picked.remote?.peerId === remote?.peerId && hostRuntime(state.hosts[hostId]!, picked.runtimeId, remote?.peerId) ? picked : undefined;
  useApp.setState({
    draft: {
      hostId, runtimeId, ...(remote && { remote }), config: session!.config, ...kept, autoRuntime: !kept,
      topic: { mainId, before: state.draft.topic?.before ?? state.draft },
    },
    focusInput: state.focusInput + 1,
  });
  selectSession(null);
}

export function newDraft(options: { hostId?: string; projectId?: string | null; group?: Group; workbenchKey?: string } = {}) {
  leaveTopic();
  const state = useApp.getState();
  const { hostId = startHostId(state), projectId, group } = options;
  setDraft({ hostId, workbenchKey: options.workbenchKey, ...(projectId !== undefined && { projectId }), group,
    ...((options.workbenchKey || !state.hosts[hostId]?.inputs[DRAFT]) && { worktree: undefined }) });
  // 上次用的 Agent 可能刚在已有对话里变过。
  checkDraft(hostId);
  selectSession(null);
  useApp.setState({ focusInput: state.focusInput + 1 });
}

export function workbenchDraft(hostId: string, projectId: string | null, resource: "todo" | "note", item: { id: string; title: string }, text = "", ownerId = hostId) {
  const { id, title } = item;
  const deviceId = useApp.getState().hosts[ownerId]!.deviceId;
  const key = "$workbench:" + JSON.stringify([deviceId, resource, id]);
  newDraft({ hostId, projectId, workbenchKey: key });
  const before = useApp.getState().hosts[hostId]!.inputs[key];
  const message = [before?.text, text && !before?.text.endsWith(text) && text].filter(Boolean).join("\n");
  setInput(key, { text: message, mentions: [{ resource, deviceId, id, title, card: true },
    ...(before?.mentions.filter(m => !m.card && !(m.resource === resource && m.id === id && m.deviceId === deviceId)) ?? [])] });
  flushInputs();
  if (resource === "note") openNotePanel(ownerId, id, title);
}

export async function refreshReferences() {
  const host = composerHost(useApp.getState());
  try {
    await connections.get(host.id)?.sessions();
  } catch (error) {
    toastError(t("error.listSessions"), errorText(error));
  }
}

/** 读取项目所在电脑的出站 Runtime，创建和交接仍发给项目所在电脑。 */
export async function loadRemoteRuntimes(hostId: string): Promise<void> {
  await connections.get(hostId)?.remoteRuntimes();
}

async function readRemoteRuntimes(c: ProtocolClient): Promise<void> {
  const { hostId } = c;
  if (!c.features.remoteRun) return;
  try {
    const { runtimes } = await c.request({ type: "ListRemoteRuntimes" });
    if (!active(c)) return;
    updateHost(hostId, { remoteRuntimes: runtimes, remoteRuntimesLoaded: true });
    checkDraft(hostId);
  } catch (error) {
    if (active(c)) toastError(t("error.readRemoteRuntimes"), errorText(error));
  }
}

/** 开关其他电脑上的一个 Agent，只能改本机的。没改成时提示原因。 */
export async function setRemoteExecution(hostId: string, peerId: string, runtimeId: string, enabled: boolean): Promise<boolean> {
  try {
    await clientFor(hostId).request({ type: "SetRemoteExecution", peerId, runtimeId, enabled });
    await loadRemoteRuntimes(hostId);
    return true;
  } catch (error) {
    toastError(t("remote.changeFailed"), errorText(error));
    return false;
  }
}

/** 自己和 Agent 聊的普通对话。只有在这里选的才记成上次用的。 */
function isPlain(state: AppState, id: string): boolean {
  const session = state.sessions[id]?.session;
  return !!session && session.kind !== "subagent" && !session.topicOf && !session.delegatedFrom && !isSuperAgent(state, id);
}

/** 换 Agent 后的配置：用新 Agent 上次用的。权限没记过就沿用原来的，Domo 和话题始终沿用。 */
function handoffConfig(id: string, runtimeId: string, remote?: RemoteTarget): SessionConfig {
  const state = useApp.getState();
  const runtime = hostRuntime(sessionHost(state, id)!, runtimeId, remote?.peerId);
  if (!runtime) return {};
  const mode = carryMode(runtime, sessionConfig(state, id).permissionMode);
  return isPlain(state, id) ? lastConfig(runtime, mode) : { ...lastModel(runtime), ...mode };
}

/** 记下选好的 Agent 和配置，每次改动都换一个请求 ID。 */
const setHandoff = (id: string, { runtimeId, remote, config }: Omit<PendingHandoff, "requestId">) =>
  useApp.setState(({ handoffs }) => ({ handoffs: { ...handoffs, [id]: { runtimeId, remote, config, requestId: crypto.randomUUID() } } }));

export const cancelHandoff = (id: string) =>
  useApp.setState((state) => {
    const { [id]: _, ...handoffs } = state.handoffs;
    return { handoffs };
  });

/** 清掉还没发出的选择。 */
const dropChoice = (id: string) =>
  useApp.setState(({ handoffs: { [id]: _handoff, ...handoffs }, nextConfig: { [id]: _config, ...nextConfig } }) => ({ handoffs, nextConfig }));

/** 正开着的对话。Domo 的设置页也能选 Agent，仍算在这个对话里。 */
const openedChat = (state: AppState) => isFullPage(state) ? null : state.selectedId;

// 选了没发送就离开，恢复原样。正在交接的留着，没成时还要用。
useApp.subscribe((state, before) => {
  const left = openedChat(before);
  if (!left || left === openedChat(state) || state.handoffs[left]?.sending) return;
  if (state.handoffs[left] || state.nextConfig[left]) dropChoice(left);
});

/** 在输入框选了接着做的 Agent，发送时才交接。选回原来的 Agent 就是取消。 */
export function pickHandoff(id: string, { runtimeId, remote }: Pick<PendingHandoff, "runtimeId" | "remote">): void {
  const state = useApp.getState();
  const session = state.sessions[id]!.session!;
  if (state.handoffs[id]?.sending) return;
  if (choiceKey(runtimeId, remote) === choiceKey(session.runtimeId, session.remote)) return cancelHandoff(id);
  setHandoff(id, { runtimeId, remote, config: handoffConfig(id, runtimeId, remote) });
}

export const previewHandoff = (sessionId: string) => sessionClient(sessionId).request({ type: "PreviewHandoff", sessionId });

/** 交给选好的 Agent，再发出输入框里的话。普通对话发到新对话，Domo 和话题仍在原对话。没交接成时内容和选择都不动。 */
export async function sendHandoff(id: string): Promise<void> {
  const state = useApp.getState();
  const pending = state.handoffs[id];
  const input = sessionHost(state, id)?.inputs[id];
  if (!pending || pending.sending || !input || !sessionLive(state, id)) return;
  const item = compose(state, id, input);
  if (!item || inputHeld(state, id, input) || sendModeOf(state, id, input) !== "send") return;
  const { runtimeId, remote, config, requestId } = pending;
  const c = sessionClient(id);
  const update = (next: PendingHandoff) => useApp.setState(({ handoffs }) => ({ handoffs: { ...handoffs, [id]: next } }));
  update({ ...pending, sending: true });
  try {
    const session = await c.request({ type: "Handoff", sessionId: id, toRuntimeId: runtimeId, ...(remote && { remote }), config }, requestId);
    if (!active(c)) return;
    if (isPlain(state, id)) rememberChoice(c.hostId, { runtimeId, remote }, config);
    // 还没发出的配置是给原 Agent 选的，不能带进下一轮。
    dropChoice(id);
    if (session.id === id) return sendFirst(c.hostId, session, id, input, item);
    // 提问卡留在原对话，回答不带过去。
    const { answers: _answers, skips: _skips, ...first } = item;
    sendFirst(c.hostId, session, id, input, first);
    const now = useApp.getState();
    if (now.selectedId === id && !now.page) selectSession(session.id);
  } catch (error) {
    if (!active(c)) return;
    if (error instanceof RequestError) setHandoff(id, pending);
    else {
      update(pending);
      settleConfig(id);
    }
    toastError(t("error.handoff"), errorCode(error) === "SessionBusy" ? t("session.handoffBusy")
      : errorText(error, remotePlace(sessionHost(useApp.getState(), id), runtimeId, remote?.peerId)));
  }
}

// —— 发送、插话和排队 ——

/** 当前输入框对应的草稿键。 */
export const inputKey = (state: AppState) => state.selectedId ?? (state.draft.topic ? `$topic:${state.draft.topic.mainId}` : state.draft.workbenchKey ?? DRAFT);

export type SendMode = "send" | "steer" | "queue";

/** 这段话现在怎么发：空闲时直接发送，进行中能插话就插话，否则排队。对方不支持插话带引用时，带引用的排队。 */
export function sendModeOf(state: AppState, id: string, { text, mentions }: Pick<Input, "text" | "mentions">): SendMode {
  const slice = state.sessions[id];
  if (!slice?.activeTurnId) {
    const waiting = slice?.sending || sessionHost(state, id)?.outbox[id]?.items.some(item => item.sent || connections.get(slice!.hostId)?.inFlight.has(item.id));
    return waiting ? "queue" : "send";
  }
  const steer = slice.session && sessionRuntime(state, slice.session)?.capabilities.steer;
  // Agent 只在一轮开头执行 / 命令，插话时会当成普通文字。
  const mentionable = !mentions.some(startsTodo) && (mentions.every(m => m.resource) || sessionHost(state, id)?.features.steerReferences);
  return steer && mentionable && !/^\/[^\s/]+(\s|$)/.test(text.trim()) ? "steer" : "queue";
}

/** 文字太长或附件还不能发，能说明原因的就提示。 */
function inputHeld(state: AppState, key: string, { text, attachments }: Input): boolean {
  if (isLongText(text)) {
    toastError(t("error.send"), t("long.hint"));
    return true;
  }
  if (!attachments?.length) return false;
  if (!canAttach(state, key)) toastError(t(inputHost(state, key)?.relayTier === "ordinary" ? "attach.ordinary" : "client.upgrade"));
  else if (attachments.length > MAX_ATTACHMENTS) toastError(t("file.count"));
  else return attachments.some(({ id }) => uploads.getState()[id]);
  return true;
}

/** 和底部待办区一样，默认显示本对话的第一件。切到子会话的卡片时，插话仍发给主对话。 */
export function nativeQuestionToSkip(state: AppState, key: string) {
  const slice = state.sessions[key];
  if (!slice?.pendingRequests.length || !sessionHost(state, key)?.features.questionSkipping) return;
  const selected = key === state.selectedId ? state.requestId : undefined;
  const { entry } = currentRequest(requestsOf(requestSources(state, key)), selected);
  if (entry?.source !== key) return;
  return entry.item.type === "question" && entry.item.canSkip ? entry.item.id : undefined;
}

/** 输入框里现在能发出的一条，没有内容时返回 undefined。 */
function compose(state: AppState, key: string, input: Input): Queued | undefined {
  const text = input.text.trim();
  const openBatch = state.sessions[key]?.openBatch;
  const { answers: draft, target: _target, ...message } = input;
  const answers = draft && inputHost(state, key)?.features.questionBatches && draft.itemId === openBatch && answeredCount(draft.picks) ? draft : undefined;
  if ((!hasInput(input) && !answers) || referenceProblem(state, key, input)) return;
  // 提交时锁定问题 ID，排队期间出现的其他问题不受影响。
  const skips = openBatch ?? nativeQuestionToSkip(state, key);
  const mentions = shiftMentions(input.mentions, input.text.trimStart().length - input.text.length);
  return { ...message, id: crypto.randomUUID(), text, mentions, ...(answers ? { answers } : skips && { skips }) };
}

/** 发送输入框里的内容。queue 为 true 时进行中也不插话，排到这一轮之后。 */
export async function sendInput(key: string, queue = false): Promise<void> {
  const state = useApp.getState();
  const host = inputHost(state, key);
  if (host?.connection.status !== "open") return;
  if (!isDraftKey(key) && !sessionLive(state, key)) {
    const input = host.inputs[key];
    if (!input || !sessionOnline(state, key) || state.sessions[key]?.stream === "failed") return;
    const release = watchSession(key, host.id);
    try {
      await new Promise<void>(resolve => {
        const stop = useApp.subscribe(now => {
          if (sessionOnline(now, key) && now.hosts[host.id]?.inputs[key] === input &&
              !sessionLive(now, key) && now.sessions[key]?.stream !== "failed") return;
          stop();
          resolve();
        });
      });
      const now = useApp.getState();
      if (sessionLive(now, key) && now.hosts[host.id]?.inputs[key] === input) return sendInput(key, queue);
    } finally {
      release?.();
    }
    return;
  }
  // 提问卡上的发送也走这里。Domo 和话题选了别的 Agent 时，先换再发。
  if (state.handoffs[key] && switchesInPlace(state, key)) return sendHandoff(key);
  const input = host.inputs[key];
  const composed = input && compose(state, key, input);
  if (!composed || inputHeld(state, key, input)) return;
  if (isDraftKey(key)) return createTask(key, composed);
  const mode = sendModeOf(state, key, composed);
  // 前面排队的会改掉对话的配置，要排队的（插话没成也会转为排队）没改过选择也记下来。
  const item: Queued = mode !== "send" || state.nextConfig[key]
    ? { ...composed, next: { runtimeId: state.sessions[key]!.session!.runtimeId, config: sessionConfig(state, key) } } : composed;
  setInput(key, { text: "", mentions: [], attachments: [], answers: undefined });
  if (mode === "send") void post(key, { ...item, direct: true }, "send");
  else if (mode === "steer" && !queue) void post(key, needsGrant(host, item) ? { ...item, direct: true } : item, "steer");
  // 回答排在其他话前面，本轮结束后先发。
  else updateOutbox(key, (box) => ({ ...box, items: item.answers ? placeSent(box.items, item) : [...box.items, item] }));
  flushInputs();
}

/** 把写在 key 里的话发给刚建好或刚换了 Agent 的对话。等它建好时仍可增删附件，只从输入框扣除这次发送的内容。before 是开始时的输入。 */
function sendFirst(hostId: string, session: Session, key: string, before: Input, item: Queued, first?: TopicMessage): void {
  // 留在原对话的已经在列表里，位置不变。
  if (session.id !== key) saveSessions(hostId, [session], "add");
  void post(session.id, { ...item, direct: true }, "send", first);
  const current = useApp.getState().hosts[hostId]?.inputs[key];
  if (!current) return;
  const unchanged = current.text === before.text && current.mentions.length === item.mentions.length &&
    current.mentions.every((mention, index) => {
      const sent = item.mentions[index]!;
      return mention.id === sent.id && mention.resource === sent.resource && mention.deviceId === sent.deviceId && mention.card === sent.card;
    });
  const attachments = current.attachments?.filter(file => !item.attachments?.some(sent => sent.id === file.id));
  setInput(key, { ...(unchanged ? { text: "", mentions: [] } : current), attachments, ...(item.answers && { answers: undefined }) }, hostId);
  flushInputs();
}

/** 新建任务并发出第一句话。没建成时内容留在输入框里。 */
async function createTask(key: string, item: Queued): Promise<void> {
  const state = useApp.getState();
  const { draft } = state;
  const c = clientFor(draft.hostId);
  const group = draftGroup(state);
  const { projectId, runtimeId, remote, topic, worktree } = draft;
  const config = draftConfig(state);
  try {
    if ((projectId === undefined && !topic) || !runtimeId) throw new Error(t("error.pickFirst"));
    if (worktree && (!projectId || !draftHost(state).projects.some(p => p.id === projectId && p.repository?.root === p.path))) {
      throw new Error(t("worktree.unavailable"));
    }
    const first = turnMessage(item);
    if (needsGrant(draftHost(state), item)) {
      await grantReferences(draftHost(state), item, first);
      if (!active(c)) return;
    }
    const branchName = worktree?.branchName?.trim();
    // 选了其他电脑上的 Runtime 时一律带 remote；主机不支持时由客户端拒绝，不退回本机。
    // 话题只能沿用主对话的 remote，这时不能写 Runtime。
    const session = await c.request(topic ? {
      type: "OpenTopic", sessionId: topic.mainId, ...(!remote && { runtimeId }), config,
    } : {
      type: "CreateSession", runtimeId,
      ...(projectId ? { projectId } : {}),
      ...(worktree && { worktree: { ...(worktree.baseBranch && { baseBranch: worktree.baseBranch }), ...(branchName && { branchName }) } }),
      ...(remote ? { remote } : {}),
      ...(Object.keys(config).length ? { config } : {}),
      ...(draftUnattended(state) ? { unattended: true } : {}),
    });
    if (!active(c)) return;
    if (!topic) rememberChoice(c.hostId, { runtimeId, remote }, config);
    sendFirst(c.hostId, session, key, draftHost(state).inputs[key]!, item, first);
    if (group) void setChatGroup(session.id, group);
    const now = useApp.getState();
    // 先打开建好的再清草稿，浏览记录里不会多出一次首页。
    if (now.draft === draft && !now.selectedId && !now.page) {
      selectSession(session.id);
      const note = item.mentions.find(m => m.card && m.resource === "note");
      const owner = note?.deviceId ? deviceHost(now.hosts, note.deviceId) : now.hosts[c.hostId];
      if (note && owner) openNotePanel(owner.id, note.id, note.title);
    }
    if (now.draft === draft && topic) leaveTopic();
    else if (now.draft === draft && draft.workbenchKey) useApp.setState({ draft: defaultDraft(now.hosts[c.hostId]!) });
    else if (now.draft === draft) setDraft({ config: undefined, unattended: undefined, worktree: undefined, group: undefined, autoRuntime: true });
    // 等它建好时又点了“新对话”，自动批准已经用掉，不留给下一个。
    else if (!topic && !now.draft.topic && now.draft.hostId === draft.hostId) {
      setDraft({ unattended: undefined, ...(now.draft.worktree === worktree && { worktree: undefined }) });
    }
  } catch (error) {
    if (!active(c)) return;
    const message = worktree && worktreeError(error);
    toastError(t("error.send"), message || errorText(error, remotePlace(useApp.getState().hosts[c.hostId], runtimeId, remote?.peerId)));
  }
}

export function worktreeError(error: unknown) {
  switch (errorCode(error)) {
    case "BranchExists": return t("worktree.exists");
    case "InvalidBranchName": return t("worktree.invalid");
    case "InvalidBaseRef": case "RemoteBranchMissing": return t("worktree.missing");
    case "WorktreeEmpty": return t("worktree.empty");
    case "PeerUnsupported": case "WorkspaceUnavailable": return t("worktree.unavailable");
  }
}

function turnMessage({ text, mentions, attachments }: Input): TopicMessage {
  const [file, ...others] = attachments ?? [];
  const files: SendTurn["attachments"] = file && [file.id, ...others.map((a) => a.id)];
  const [first, ...rest] = mentions.filter((mention) => !mention.peerId && !mention.partner && !mention.resource).map((mention) => mention.id);
  const [remote, ...remotes] = mentions.flatMap(({ id: sessionId, title, peerId }) => peerId ? [{ peerId, sessionId, title }] : []);
  const [partner, ...partners] = mentions.flatMap(({ id: partnerId, title: name, partner: picked }) => picked ? [{ id: partnerId, name }] : []);
  const [resource, ...resources] = mentions.flatMap(m =>
    m.resource ? [{ pluginId: "workbench", kind: m.resource, id: m.id, title: m.title, ...(startsTodo(m) && { start: true }) }] : []);
  return {
    ...(resource && { resourceReferences: [resource, ...resources] }),
    text, ...(files && { attachments: files }), ...(first && { references: [first, ...rest] as [string, ...string[]] }),
    ...(remote && { remoteReferences: [remote, ...remotes] as NonNullable<SendTurn["remoteReferences"]> }),
    ...(partner && { partners: [partner, ...partners] as NonNullable<SendTurn["partners"]> }),
  };
}

function commandFor(id: string, item: Queued, mode: "send" | "steer", first?: TopicMessage): SendTurn | SteerTurn {
  const state = useApp.getState();
  const { answers, skips, next } = item;
  const message = {
    sessionId: id, ...(first ?? turnMessage(item)),
    ...(answers && { answers: { itemId: answers.itemId, results: resultsOf(answers.picks) } }),
    ...(!answers && sessionHost(state, id)?.features.questionSkipping && { skipQuestions: skips ? [skips] : [] }),
  };
  if (mode === "steer") return { type: "SteerTurn", ...message, turnId: state.sessions[id]!.activeTurnId! };
  // 排队期间换了 Agent，给原 Agent 选的就不再适用。
  return {
    type: "SendTurn", ...message,
    ...(next && next.runtimeId === state.sessions[id]!.session?.runtimeId ? { config: next.config } : {}),
  };
}

/** 跨机只要求对话电脑能接收引用，工作台开关和条目都看存放它的电脑。 */
export function referenceProblem(state: AppState, key: string, input: Input) {
  const target = inputHost(state, key);
  for (const m of input.mentions) {
    if (!m.resource) continue;
    const owner = m.deviceId ? deviceHost(state.hosts, m.deviceId) : target;
    const name = owner && oneComputer(state) ? t("update.local") : owner?.name ?? (m.deviceId ? deviceName(state.hosts, m.deviceId) : t("panels.otherComputer"));
    if (!owner || owner.connection.status !== "open") return t("workbench.connect", { name });
    if (owner !== target) {
      if (!target || target.connection.status !== "open") return t("workbench.connect", { name: target?.name ?? t("panels.otherComputer") });
      const old = [owner, target].find(h => !h.features.resourceAccess || !h.deviceId || h.relayTier === "ordinary");
      if (old) return t(old.relayTier === "ordinary" ? "workbench.direct" : "workbench.upgrade", { name: old.name });
    }
    if (!(m.resource === "artifact" ? owner.features.artifacts : owner.features.workbench)) return t("workbench.upgrade", { name });
    if (!(m.resource === "artifact" ? artifactsEnabled(owner) : todosOnline(owner))) return t("workbench.enable", { name });
    const deleted = m.resource === "todo" ? owner.todoStatus === "ready" && !owner.todos?.some(row => row.id === m.id)
      : m.resource === "note" ? owner.noteStatus === "ready" && !owner.notes?.some(row => row.id === m.id)
      : owner.removedArtifacts?.has(m.id) || (owner.artifactStatus === "ready" && !owner.artifacts?.some(row => row.id === m.id));
    if (deleted) return t("workbench.gone", { title: m.title });
  }
}

function resourceError(error: unknown, target: HostState, owner: string, title: string) {
  switch (errorCode(error)) {
    case "PeerNotLinked": return t("workbench.link", { a: owner, b: target.name });
    case "TargetOffline": return t("workbench.unreachable", { a: owner, b: target.name });
    case "PluginUnavailable": return t("workbench.enable", { name: owner });
    case "NotFound": return t("workbench.gone", { title });
    case "PeerUnsupported": return t("workbench.upgrade", { name: owner });
    case "PermissionDenied": return t("workbench.reselect");
  }
}

const needsGrant = (host: HostState, input: Input) =>
  input.mentions.some(m => m.resource && m.deviceId && m.deviceId !== host.deviceId);

async function grantReferences(target: HostState, input: Input, message: TopicMessage) {
  for (const [index, m] of input.mentions.filter(mention => mention.resource).entries()) {
    if (!m.deviceId || m.deviceId === target.deviceId) continue;
    const owner = deviceHost(useApp.getState().hosts, m.deviceId);
    if (!owner) throw new Error(t("workbench.connect", { name: deviceName(useApp.getState().hosts, m.deviceId) }));
    try {
      const { source } = await clientFor(owner.id).request({ type: "GrantResource", kind: m.resource!, id: m.id, deviceId: target.deviceId! });
      if (source.deviceId !== m.deviceId) throw new Error(t("workbench.reselect"));
      message.resourceReferences![index]!.source = source;
    } catch (error) {
      if (useApp.getState().hosts[owner.id]?.connection.status !== "open") throw new Error(t("workbench.connect", { name: owner.name }), { cause: error });
      throw new Error(resourceError(error, target, owner.name, m.title) ?? errorText(error), { cause: error });
    }
  }
}

/** 只在真正出队时申请。收到回执前保留完整命令，断线重发不能重新申请。 */
async function post(id: string, item: Queued, mode: "send" | "steer", first?: TopicMessage) {
  const state = useApp.getState();
  const host = sessionHost(state, id)!;
  const { client, inFlight } = sessionConnection(id);
  if (inFlight.has(item.id)) return;
  const retry = mode === "send" ? item.retry : undefined;
  const sent = retry ?? commandFor(id, item, mode, first);
  if (isLongText(item.text)) return refused(id, item, sent, new RequestError({ type: "CommandError", code: "TooLarge", message: t("long.hint") }));
  const problem = item.attachments?.length && host.relayTier === "ordinary" ? t("attach.ordinary") : referenceProblem(state, id, item);
  if (problem) return refused(id, item, sent, new Error(problem), problem);
  if (!retry && !first && needsGrant(host, item)) {
    inFlight.add(item.id);
    // 申请期间退出时还没有发过命令，重启后作为普通待发项显示，仍可编辑或移除。
    const waiting = { ...item, direct: undefined };
    updateOutbox(id, box => ({ ...box, items: placeSent(box.items, waiting) }));
    const pending = () => active(client) && sessionHost(useApp.getState(), id)?.outbox[id]?.items.includes(waiting);
    try {
      await grantReferences(host, item, sent);
      if (!pending()) return;
    } catch (error) {
      if (pending()) refused(id, item, sent, error, errorText(error));
      return;
    } finally {
      inFlight.delete(item.id);
    }
  }
  updateOutbox(id, box => ({ ...box, items: placeSent(box.items, { ...item, sent }) }));
  if (mode === "send") updateSlice(id, slice => ({ ...slice, sending: true }));
  void deliver(id, { ...item, sent }, sent);
}

async function deliver(id: string, item: Queued, sent: SendTurn | SteerTurn): Promise<void> {
  const { client: c, inFlight } = sessionConnection(id);
  // 排队的总带着配置，和对话现在的一样就是没改过，不用记。
  const before = useApp.getState().sessions[id]?.session?.config;
  const changed = sent.type === "SendTurn" && sent.config && !(before && sameConfig(before, sent.config)) ? sent.config : undefined;
  inFlight.add(item.id);
  try {
    const result = await c.request(sent, item.id);
    if (!active(c)) return;
    removeQueued(id, item.id);
    const state = useApp.getState();
    if (changed && isPlain(state, id)) rememberChoice(c.hostId, state.sessions[id]!.session!, changed);
    // 重发时这一轮可能早已开始甚至结束，已看到它的条目就不再算发送中。
    if (result.type === "Turn") {
      updateSlice(id, (slice) => ({ ...slice, sending: !slice.items.some((entry) => entry.turnId === result.id) }));
    }
  } catch (error) {
    if (!active(c)) return;
    if (sent.type === "SendTurn") updateSlice(id, (slice) => ({ ...slice, sending: false }));
    // 断线时不知道有没有送到，留着命令，重连后用同一个 ID 再发。
    if (!(error instanceof RequestError) && sessionHost(useApp.getState(), id)?.connection.status !== "open") return;
    refused(id, item, sent, error);
  } finally {
    inFlight.delete(item.id);
  }
  pump(id);
}

/** @ 了搭档的消息没送达时，要用户处理的原因。 */
function partnerProblem(error: unknown): string | undefined {
  if (errorCode(error) === "NotFound") return t("error.partnerGone");
  if (error instanceof RequestError && error.error.type === "UnsupportedCapability" && error.error.capability === "sessionMcp") return t("error.partnerUnsupported");
}

/** 只有明确没收下的插话才能转为排队。送达不明时让用户核对后决定。 */
function refused(id: string, item: Queued, sent: SendTurn | SteerTurn, error: unknown, problem?: string): void {
  const code = errorCode(error);
  const target = sessionHost(useApp.getState(), id)!;
  const refs = sent.resourceReferences;
  if (!problem && refs?.length) {
    const state = useApp.getState();
    const names = new Set(refs.flatMap(r => r.source ? [deviceHost(state.hosts, r.source.deviceId)?.name ?? r.source.name] : []));
    const name = names.size ? joinList([...names]) : oneComputer(state) ? t("update.local") : target.name;
    problem = referenceProblem(state, id, item) ?? resourceError(error, target, name, joinList(refs.map(r => r.title)));
  }
  const reason = problem ?? (sent.partners && partnerProblem(error)) ?? (sent.type === "SteerTurn" && code === "TurnBusy" ? t("queue.steerBusy")
    : errorText(error, sessionPlace(useApp.getState(), id)));
  const busy = sent.type === "SendTurn" && (code === "TurnBusy" || code === "SessionBusy");
  const uncertain = !problem && sent.type === "SteerTurn" &&
    (!(error instanceof RequestError) || code === "SteerUnconfirmed" || code === "InternalError");
  // 回答没被收下时再发也一样，退回去让用户重填。
  const unanswered = !!item.answers && ["NotPending", "NotFound", "InvalidArguments"].includes(code ?? "");
  if ((item.direct && !busy && (sent.type === "SendTurn" || problem)) || code === "AttachmentNotFound" || code === "TooLarge" || uncertain || unanswered) {
    updateOutbox(id, ({ items }) => ({ items: items.filter((entry) => entry.id !== item.id), paused: true }));
    // 拒绝可能早于卡片更新，也可能晚于下一张卡。旧卡的文字直接退回正文。
    const written = code === "NotPending" && batchText(item.answers);
    // 等结果时又改过选择的，以新的为准。
    const restore = useApp.getState().nextConfig[id] ? restoreInput : putBack;
    restore(id, written ? {
      ...item, answers: undefined, text: [written, item.text].filter(Boolean).join("\n"),
      mentions: shiftMentions(item.mentions, written.length + 1),
    } : item);
    settleAnswers(id);
    if (code === "NotPending") toastError(t("batch.taken"), written || item.text || item.attachments ? t("batch.takenKept") : undefined);
    else if (uncertain) toastError(t("error.steerUnconfirmed"), t("error.steerUnconfirmedDesc"), reason);
    else toastError(t("error.send"), reason);
    return;
  }
  const { sent: _, direct: _direct, ...queued } = item;
  if (item.sent?.type === "SendTurn" && item.sent.resourceReferences?.some(r => r.source)) queued.retry = item.sent;
  const stop = !!problem || sent.type === "SendTurn" && !busy;
  updateOutbox(id, (box) => ({
    items: box.items.map((entry) => entry.id === item.id ? queued : entry),
    ...(box.paused || stop ? { paused: true } : {}),
  }));
  // 插话时这一轮刚好结束，接着当新的一轮发出，不必打扰用户。
  if (!stop && sent.type === "SteerTurn" && code !== "TurnNotActive") toastError(t("queue.steerFailed"), reason);
  if (stop) toastError(t("queue.sendFailed"), reason);
  // 别的操作占着会话时不一定有轮次事件，稍后再试。
  if (busy) setTimeout(() => pump(id), 1000);
}

const batchText = (answers: Input["answers"]) => answers?.picks.map((pick) => pick.text).filter(Boolean).join("\n");

/** 别处先答完时保留自己写的字。daemon 没能送达而恢复等待时，把交上去的回答填回来。 */
function settleAnswers(id: string, before?: SessionItem): void {
  const state = useApp.getState();
  const draft = sessionHost(state, id)?.inputs[id]?.answers;
  const openBatch = state.sessions[id]?.openBatch;
  if (draft && draft.itemId !== openBatch) {
    setAnswers(id, undefined);
    const text = batchText(draft);
    if (text) {
      restoreInput(id, { text, mentions: [] });
      const slice = state.sessions[id]!;
      const card = slice.items[slice.index[draft.itemId]!];
      toastError(t(card?.status === "answered" ? "batch.answeredElsewhere" : "batch.taken"), t("batch.draftKept"));
    }
  }
  if (before?.type === "questionBatch" && before.results && before.id === openBatch) setAnswers(id, { itemId: before.id, picks: picksOf(before.results) });
}

/** 下一条该发的话。提问卡在等时，只发回答它的，和写的时候已经看到它的。 */
const nextQueued = ({ items }: Outbox, { openBatch }: SessionSlice) =>
  items.find((item) => item.answers || !openBatch || item.skips === openBatch);

/** 推进一个会话的队列：重发结果不明的；空闲、没有等用户确认的事且上一轮正常结束时，发出下一条。 */
function pump(id: string): void {
  const state = useApp.getState();
  const { sessions } = state;
  const box = sessionHost(state, id)?.outbox[id];
  const slice = sessions[id];
  if (!box || !slice) return;
  if (slice.stream !== "live") return;
  const { inFlight } = sessionConnection(id);
  const ordinary = sessionHost(state, id)?.relayTier === "ordinary";
  // 降档时保留原请求和附件，等完整连接恢复再用同一个 ID 核对，不能改为只发文字。
  for (const item of box.items) {
    const sent = item.sent;
    if (!sent || inFlight.has(item.id) || ordinary && (sent.attachments || sent.resourceReferences)) continue;
    const features = sessionHost(state, id)!.features;
    if (sent.resourceReferences?.some(ref => !(ref.source ? features.resourceAccess : ref.kind === "artifact" ? features.artifacts : features.workbench))) continue;
    void deliver(id, item, sent);
  }
  if (box.paused || isBusy(slice) || box.items.some(item => item.sent || inFlight.has(item.id))) return;
  const next = nextQueued(box, slice);
  if (!next || (ordinary && next.attachments?.length) || (slice.pendingRequests.length && !next.answers)) return;
  if (slice.lastTurn?.status === "completed") void post(id, next, "send");
  else updateOutbox(id, (current) => ({ ...current, paused: true }));
}

const isBusy = (slice: SessionSlice) => slice.activeTurnId !== undefined || slice.sending;

/** 不再等：进行中就插话，空闲就作为下一轮发出。 */
export function sendQueuedNow(id: string, itemId: string): void {
  if (!sessionLive(useApp.getState(), id)) return;
  const state = useApp.getState();
  const item = sessionHost(state, id)?.outbox[id]?.items.find((entry) => entry.id === itemId);
  if (!item || item.sent) return;
  const mode = sendModeOf(state, id, item);
  if (mode !== "queue") void post(id, item, mode);
}

/** 停住的队列接着发。 */
export function resumeQueue(id: string): void {
  if (!sessionLive(useApp.getState(), id)) return;
  updateOutbox(id, ({ items }) => ({ items }));
  const state = useApp.getState();
  const { sessions } = state;
  const box = sessionHost(state, id)?.outbox[id];
  if (!box || isBusy(sessions[id]!) || box.items.some((item) => item.sent)) return;
  const next = nextQueued(box, sessions[id]!);
  if (next) void post(id, next, "send");
}

/** 把一条连同提交时的选择放回输入框。选择是完整的一套，当时没设的项也不沿用对话之后的。 */
function putBack(id: string, item: Queued): void {
  restoreInput(id, item);
  const { next } = item;
  if (!next || next.runtimeId !== useApp.getState().sessions[id]?.session?.runtimeId) return;
  const unset = { modelId: undefined, options: undefined, permissionMode: undefined, planMode: undefined };
  useApp.setState(({ nextConfig }) => ({ nextConfig: { ...nextConfig, [id]: { ...unset, ...next.config } } }));
  settleConfig(id);
}

/** 放回输入框修改。 */
export function editQueued(id: string, item: Queued): void {
  removeQueued(id, item.id);
  putBack(id, item);
}

/** 改当前任务的模型、选项或权限。新任务和等着交接的直接改选好的配置，已有任务随下一轮发出。 */
export function changeConfig(change: SessionConfig): void {
  const state = useApp.getState();
  const { selectedId: id, handoffs } = state;
  if (!id) return setDraft({ config: mergeConfig(draftConfig(state), change) });
  const pending = handoffs[id];
  if (pending?.sending) return;
  if (pending) return setHandoff(id, { ...pending, config: mergeConfig(pending.config, change) });
  useApp.setState({ nextConfig: { ...state.nextConfig, [id]: { ...state.nextConfig[id], ...change } } });
  settleConfig(id);
}

/** 选择已经生效，或换了 Agent 后不再适用，就清掉。before 是更新前的会话。 */
function settleConfig(id: string, before?: Session): void {
  const state = useApp.getState();
  const session = state.sessions[id]?.session;
  const pending = state.handoffs[id];
  // 交接的回执丢了，但其实已经换好。
  if (session && pending && !pending.sending && choiceKey(pending.runtimeId, pending.remote) === choiceKey(session.runtimeId, session.remote)) cancelHandoff(id);
  if (!state.nextConfig[id] || !session) return;
  if ((before ?? session).runtimeId === session.runtimeId && !sameConfig(session.config, sessionConfig(state, id))) return;
  const { [id]: _, ...nextConfig } = state.nextConfig;
  useApp.setState({ nextConfig });
}

export async function stopBackgroundTask(sessionId: string, taskId: string) {
  try {
    await sessionClient(sessionId).request({ type: "StopBackgroundTask", sessionId, taskId });
    return true;
  } catch (error) {
    toastError(t("error.stop"), errorText(error));
    return false;
  }
}

export async function stopTurn(sessionId: string): Promise<void> {
  if (!sessionLive(useApp.getState(), sessionId)) return;
  const turnId = useApp.getState().sessions[sessionId]?.activeTurnId;
  if (!turnId) return;
  try {
    await sessionClient(sessionId).request({ type: "CancelTurn", sessionId, turnId });
  } catch (error) {
    toastError(t("error.stop"), errorText(error));
  }
}

export async function decideDelegation(sessionId: string, delegationId: string, decision: DelegationDecision) {
  if (!sessionLive(useApp.getState(), sessionId)) return;
  try {
    await sessionClient(sessionId).request({ type: "DecideDelegation", sessionId, delegationId, decision });
  } catch (error) {
    toastError(t("error.approval"), errorText(error));
  }
}

export async function decideApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void> {
  if (!sessionLive(useApp.getState(), sessionId)) return;
  try {
    await sessionClient(sessionId).request({ type: "DecideApproval", sessionId, approvalId, decision });
  } catch (error) {
    toastError(t("error.approval"), errorText(error));
  }
}

export async function skipQuestion(sessionId: string, questionId: string): Promise<void> {
  if (!sessionLive(useApp.getState(), sessionId)) return;
  try {
    await sessionClient(sessionId).request({ type: "SkipQuestion", sessionId, questionId });
  } catch (error) {
    toastError(t("error.skipQuestion"), errorText(error));
  }
}

export async function answerQuestion(sessionId: string, questionId: string, answer: QuestionAnswer): Promise<boolean> {
  if (!sessionLive(useApp.getState(), sessionId)) return false;
  try {
    await sessionClient(sessionId).request({ type: "AnswerQuestion", sessionId, questionId, answer });
    return true;
  } catch (error) {
    toastError(t("error.answer"), errorText(error));
    return false;
  }
}

export async function setUnattended(sessionId: string, enabled: boolean): Promise<void> {
  try {
    putSession(sessionId, await sessionClient(sessionId).request({ type: "SetUnattended", sessionId, enabled }));
  } catch (error) {
    toastError(t(enabled ? "error.unattendedOn" : "error.unattendedOff"), errorText(error));
  }
}

export function getSessionInjections(sessionId: string, includeContext?: boolean) {
  return sessionClient(sessionId).request({ type: "GetSessionInjections", sessionId, includeContext });
}

/** 只传要改的项，null 恢复默认。失败由调用方提示。 */
export async function setSuperAgentSettings(sessionId: string, change: Omit<SetSuperAgentSettings, "type" | "sessionId">): Promise<void> {
  const c = sessionClient(sessionId);
  const session = await c.request({ type: "SetSuperAgentSettings", sessionId, ...change });
  keepImage(c.hostId, change.avatar, session.superAgentSettings?.avatar);
  putSession(sessionId, session);
}

/** 刚上传的图片不用再读一次。 */
function keepImage(hostId: string, sent: AvatarUpdate | ProjectAvatarUpdate | null | undefined, saved: Avatar | ProjectAvatar | undefined): void {
  if (sent?.type !== "image" || saved?.type !== "image") return;
  updateHost(hostId, ({ avatars }) => ({ avatars: { ...avatars, [saved.id]: imageUrl(sent.data) } }));
}

/** 建好 Domo 并进入它的空对话，不发消息。open 为 false 时只建好，不进入。没建成时抛出；建好后头像和长期要求没存上只提示，长期要求留在设置页里待保存。 */
export async function createSuperAgent(
  hostId: string, session: Omit<CreateSession, "type">, settings: Pick<SetSuperAgentSettings, "avatar" | "roleInstructions">, open = true,
): Promise<void> {
  const c = clientFor(hostId);
  const created = await c.request({ type: "CreateSession", ...session });
  if (!active(c)) return;
  const { id } = created;
  saveSessions(hostId, [created], "add");
  if (Object.keys(settings).length) {
    try {
      await setSuperAgentSettings(id, settings);
    } catch (error) {
      if (settings.roleInstructions) setRoleDraft(id, settings.roleInstructions);
      toastError(t(settings.roleInstructions ? "agent.createPartial" : "avatar.createFailed"), errorText(error));
    }
  }
  if (!open) return;
  selectSession(id);
  useApp.setState((state) => ({ focusInput: state.focusInput + 1 }));
}

/** 设置头像，null 恢复默认。失败由调用方提示。 */
export const setAvatar = (sessionId: string, avatar: AvatarUpdate | null) => setSuperAgentSettings(sessionId, { avatar });

export async function loadGlobalDelegationTools(hostId: string): Promise<void> {
  try {
    const { enabled, requireApproval } = await clientFor(hostId).request({ type: "GetGlobalDelegationTools" });
    updateHost(hostId, { globalDelegationTools: enabled, requireApproval });
  } catch (error) {
    toastError(t("error.readDelegationTools"), errorText(error));
  }
}

export async function setGlobalDelegationTools(hostId: string, change: { enabled: boolean; requireApproval?: boolean }): Promise<void> {
  try {
    const { enabled, requireApproval } = await clientFor(hostId).request({ type: "SetGlobalDelegationTools", ...change });
    updateHost(hostId, { globalDelegationTools: enabled, requireApproval });
  } catch (error) {
    toastError(t("error.setDelegationTools"), errorText(error));
  }
}

/** 打开主区的整页；传 undefined 回到刚才的任务或没发出的草稿。 */
export function setPage(page: AppState["page"]): void {
  useApp.setState({ page });
  if (page === "settings" && useApp.getState().hosts.local.features.peerBinding) void loadPeers();
}

/** 打开一个总管的设置页。 */
export function openSuperAgentSettings(id: string): void {
  selectView(id, { page: "superAgent" });
}

/** 永久删除一个 Domo 及其本机级联会话，成功后清理本地缓存并切离当前页。 */
export async function deleteSession(sessionId: string): Promise<void> {
  const c = sessionClient(sessionId);
  const { hostId } = c;
  const { sessionIds } = await c.request({ type: "DeleteSession", sessionId });
  if (!active(c)) return;
  applyDeletedSessions(hostId, sessionIds);
}

/** 收到删除响应或 SessionsDeleted 推送后，原子清理被删会话状态并安全切离。 */
function applyDeletedSessions(hostId: string, sessionIds: string[]): void {
  const current = useApp.getState();
  const dropped = new Set(sessionIds.filter((id) => {
    const owner = current.sessions[id]?.hostId;
    return !owner || owner === hostId;
  }));
  if (!dropped.size) return;

  // 先清长期要求草稿，避免 Domo 设置页卸载时误弹“长期要求还没保存”提示。
  const connection = connections.get(hostId);
  for (const id of dropped) {
    setRoleDraft(id);
    connection?.client.unsubscribe(id);
    connection?.notices.delete(id);
    connection?.readers.delete(id);
  }
  dropPanelSessions(dropped);
  dropUsageSessions(dropped);
  useShell.setState((shell) => {
    const expanded = { ...shell.expanded };
    const quietTopics = { ...shell.quietTopics };
    let changed = false;
    for (const id of dropped) {
      for (const key of [`topics:${id}`, `topics:${id}/all`]) {
        if (key in expanded) { delete expanded[key]; changed = true; }
      }
      if (id in quietTopics) { delete quietTopics[id]; changed = true; }
    }
    return changed ? { expanded, quietTopics } : {};
  });

  useApp.setState((state) => {
    const sessions = { ...state.sessions };
    const nextConfig = { ...state.nextConfig };
    const handoffs = { ...state.handoffs };
    const reviewing = state.reviewing && dropped.has(state.reviewing) ? undefined : state.reviewing;
    for (const id of dropped) {
      delete sessions[id];
      delete nextConfig[id];
      delete handoffs[id];
    }
    const sessionOrder = state.sessionOrder.filter((id) => !dropped.has(id));
    const host = state.hosts[hostId];
    let hosts = state.hosts;
    if (host) {
      const agentTexts = { ...host.agentTexts };
      const activities = host.activities ? { ...host.activities } : undefined;
      const avatars = { ...host.avatars };
      const readSeq = { ...host.readSeq };
      const inputs = { ...host.inputs };
      const outbox = { ...host.outbox };
      for (const id of dropped) {
        delete agentTexts[id];
        if (activities) delete activities[id];
        delete avatars[id];
        delete readSeq[id];
        delete inputs[id];
        delete inputs[`$topic:${id}`];
        delete outbox[id];
      }
      hosts = { ...state.hosts, [hostId]: { ...host, agentTexts, ...(activities && { activities }), avatars, readSeq, inputs, outbox } };
    }
    const selectedDropped = !!state.selectedId && dropped.has(state.selectedId);
    const topicDropped = !!state.draft.topic && dropped.has(state.draft.topic.mainId);
    const reveal = state.reveal && dropped.has(state.reveal.sessionId) ? undefined : state.reveal;
    const draft = topicDropped ? defaultDraft(hosts[hostId] ?? hosts[LOCAL_HOST]!) : state.draft;
    return {
      sessions,
      sessionOrder,
      nextConfig,
      handoffs,
      reviewing,
      hosts,
      reveal,
      draft,
      ...(selectedDropped ? {
        selectedId: null,
        requestId: undefined,
        page: state.page === "superAgent" ? undefined : state.page,
      } : {}),
    };
  });
  const state = useApp.getState();
  const cache = connections.get(hostId)?.cache;
  if (state.hosts[hostId]?.catalog === "current") {
    cache?.reconcile(state.sessionOrder.filter(id => state.sessions[id]?.hostId === hostId));
    cache?.flush();
  }
}

/** 打开某台电脑的插件页。 */
export function openPlugins(hostId: string): void {
  pickPageHost("plugins", hostId);
  setPage("plugins");
}

// 刷新类命令返回完整 Runtime，客户端已按收帧顺序写进目录；这里只把失败交给调用方显示。
/** 本机后台服务没能启动时立即再试。先回到正在连接，再失败时重新写明。 */
export function retryLocal(): void {
  updateHost(LOCAL_HOST, ({ connection: { status } }) => ({ connection: { status } }));
  clientFor(LOCAL_HOST).retry();
}

export const refreshRuntime = (hostId: string, runtimeId: string) => clientFor(hostId).request({ type: "RefreshRuntime", runtimeId });
export const setFavoriteModels = (hostId: string, runtimeId: string, modelIds: string[]) => clientFor(hostId).request({ type: "SetFavoriteModels", runtimeId, modelIds });
export const refreshQuota = (hostId: string, runtimeId: string) => clientFor(hostId).request({ type: "RefreshQuota", runtimeId });
export const checkRuntimeUpdate = (hostId: string, runtimeId: string) => clientFor(hostId).request({ type: "CheckRuntimeUpdate", runtimeId });
export const updateRuntime = (hostId: string, runtimeId: string) => clientFor(hostId).request({ type: "UpdateRuntime", runtimeId });

export async function forkSession(sessionId: string, at: ForkPoint): Promise<void> {
  const c = sessionClient(sessionId);
  try {
    const session = await c.request({ type: "ForkSession", sessionId, at });
    if (!active(c)) return;
    saveSessions(c.hostId, [session], "add");
    selectSession(session.id);
  } catch (error) {
    toastError(t("error.fork"), errorText(error, sessionPlace(useApp.getState(), sessionId)));
  }
}

const openTopic = async (command: Omit<OpenTopic, "type">): Promise<Session | undefined> => {
  const c = sessionClient(command.sessionId);
  const session = await c.request({ type: "OpenTopic", ...command });
  if (!active(c)) return;
  if (!useApp.getState().sessions[session.id]?.session) saveSessions(c.hostId, [session], "add");
  return session;
};

/** 从主对话的一条消息，或接着快满的旧话题开新话题，然后打开它。 */
export async function openTopicFrom(command: Pick<OpenTopic, "sessionId" | "at" | "continueFrom" | "archivePrevious">): Promise<void> {
  try {
    const session = await openTopic(command);
    if (session) selectSession(session.id);
  } catch (error) {
    toastError(t("topic.openFailed"), errorCode(error) === "SessionBusy" ? t("topic.busy") : errorText(error, sessionPlace(useApp.getState(), command.sessionId)));
  }
}

/** 正在开始的提议和上次失败的原因，键见 proposalKey。选过的 Agent 也记在这里，滚出去再回来不丢。 */
export interface ProposalChoice { runtimeId?: string; config?: SessionConfig; starting?: boolean; error?: string }
export const useProposals = create<Record<string, ProposalChoice>>(() => ({}));
export const proposalKey = (itemId: string, topicId: string) => `${itemId}/${topicId}`;
export const setProposal = (key: string, change: ProposalChoice) =>
  useProposals.setState((state) => ({ [key]: { ...state[key], ...change } }));

/** 开始总管提议的一项。留在主对话里，失败时原因写在这一项上。 */
export async function startProposal(sessionId: string, itemId: string, topicId: string, retryFirstMessage = false): Promise<void> {
  const key = proposalKey(itemId, topicId);
  const { runtimeId, config, starting } = useProposals.getState()[key] ?? {};
  if (starting) return;
  setProposal(key, { starting: true, error: undefined });
  try {
    if (retryFirstMessage) await openTopic({ sessionId, proposal: { itemId, topicId, retryFirstMessage } });
    else await openTopic({ sessionId, proposal: { itemId, topicId }, ...(runtimeId && { runtimeId }), ...(config && { config }) });
  } catch (error) {
    // 另选的 Agent 都在项目所在的电脑上。
    setProposal(key, { error: errorText(error, runtimeId ? undefined : sessionPlace(useApp.getState(), sessionId)) });
  } finally {
    setProposal(key, { starting: false });
  }
}

/** 打开一次交回在另一边的卡片。两边在同一台电脑，另一边可能已归档、不在列表里，电脑取当前会话的。 */
export function openTopicResult(from: string, { topicSessionId, mainSessionId, revision }: TopicResultItem): void {
  const sessionId = from === topicSessionId ? mainSessionId : topicSessionId;
  openSession(sessionId, sessionHost(useApp.getState(), from)?.id);
  useApp.setState({ reveal: { sessionId, find: (item) => isResult(item, topicSessionId, revision) } });
}

export const revealed = (): void => useApp.setState({ reveal: undefined });

/** 新建无项目会话处理 CLI 更新失败：发出处理目标后打开它，不自动执行任何命令。 */
export async function handUpdateFailureToAgent(hostId: string, failed: Runtime, runtimeId: string, message: string): Promise<boolean> {
  const c = clientFor(hostId);
  let sessionId: string | undefined;
  try {
    const session = await c.request({
      type: "CreateSession", runtimeId, delegationTools: false, title: t("updateTask.title", { harness: failed.harness }),
    });
    if (!active(c)) return false;
    sessionId = session.id;
    saveSessions(c.hostId, [session], "add");
    await loadProjects(c);
    selectSession(session.id);
    updateSlice(session.id, (slice) => ({ ...slice, sending: true }));
    await c.request({ type: "SendTurn", sessionId: session.id, text: updateFailureTask(failed, message) });
    return true;
  } catch (error) {
    if (!active(c)) return false;
    if (sessionId) updateSlice(sessionId, (slice) => ({ ...slice, sending: false }));
    toastError(t("error.handToAgent"), errorText(error));
    return false;
  }
}
