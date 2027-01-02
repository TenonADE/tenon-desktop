import type { ApprovalItem, QuestionBatchItem, Command, DelegationItem, PeerFeatures, PeerTarget, Project, Runtime } from "@tenonade/protocol";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { DesktopBridge, PendingPeer, Route } from "../../shared/bridge";
import { listComputers } from "../components/computers/use-computers";
import { remoteMentions } from "../components/session-mentions";
import { toastManager } from "../components/ui/toast";
import { ProtocolClient } from "../lib/client";
import { commandError, MockDaemon, type CommandHandlers } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { rememberChoice, useLastChoices } from "./last-choice";
import {
  addProject, changeConfig, createPairingOffer, getAssistSettings, getLanStatus, getRelayStatus, listDirectory, listTrustedClients, loadRemoteRuntimes, newDraft,
  decideApproval, loadEarlier, openDelegatedFrom, openDelegation, openPeerSession, openSession, pairHost, removeHost, renameSession, revokeTrustedClient, sendInput,
  removePartner, savePartner, selectSession, setAssistSettings, setDraft, setLanEnabled, setMockOnline, setPeerEnabled, setPeerGrant, setRelay, setUnattended, startClients, stopClients, updateDisplay, watchPluginView, watchSession,
} from "./actions";
import { startMonitor } from "./notification-monitor";
import { selectedChat } from "./subagents";
import { useShell } from "./shell";
import { viewKey } from "./connections";
import { flushInputs, setInput } from "./outbox";
import { attachFiles, attachmentBlob, canAttach, removeAttachment } from "./attachments";
import { canAddProject, displayLocked, draftConfig, LOCAL_HOST, markRead, needSource, pendingCount, selectRowStatus, sessionBranch, sessionHost, sessionProject, sessionRuntimeLabel, updateHost, uploads, useApp } from "./store";

const A = "2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y";
const B = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
let local: MockDaemon;
let remote: MockDaemon;
let first: string;
let second: string;
const state = useApp.getState;
const saved = new Map<string, string>();
/** 其他电脑的每条途径等它完成才连上，默认立即连上。 */
let dialing: Partial<Record<Route, Promise<unknown>>> = {};
vi.mock("../lib/mock/scenario", () => ({
  createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon: local }, { id: B, name: "B", daemon: remote }],
}));

vi.mock("../lib/port-transport", () => ({
  openPortTransport: async (hostId: string, handlers: TransportHandlers, route: Route) => {
    if (hostId === LOCAL_HOST) return local.open(handlers, route);
    await dialing[route];
    return remote.open(handlers, route);
  },
}));

function machine(name: string, harness: string, commands: CommandHandlers = {}, features: PeerFeatures = {}, ordinary = false) {
  const project: Project = {
    type: "Project", id: "p", deviceId: name, name, path: "/" + name,
    repository: { id: "repo", root: "/" + name, branch: name + "-main", worktree: false },
  };
  const runtime: Runtime = {
    type: "Runtime", id: "r", deviceId: name, harness, accountId: "a", models: [],
    capabilities: {
      resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
      subSessions: false, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: false, fork: false,
      contextCompaction: false, imageInput: false, permissionModes: ["auto"],
    },
  };
  return new MockDaemon({
    relayTier: ordinary ? "ordinary" : undefined,
    projects: [project], runtimes: [runtime], device: { type: "Device", id: name, name },
    features: {
      sessionManagement: true, sessionCollaboration: true, projectDirectories: true, assistSettings: true, plugins: true, attachments: true, inputSuggestions: true,
      peerBinding: true, lanControl: name === "A", relayControl: name === "A", displaySettings: true, ...features,
    },
    commands: {
      GetPeerIdentity: () => ({ type: "PeerIdentity", name, deviceId: name, peerId: A }),
      ListPeers: () => ({ type: "PeerList", peers: [] }),
      ...commands,
    },
  });
}

const requests = (daemon: MockDaemon, type: Command["type"]) => daemon.received.flatMap((message) =>
  message.type === "Request" && message.command.type === type ? [message.command] : []);

async function ready() {
  await vi.waitFor(() => {
    expect(state().hosts.local.connection.status).toBe("open");
    expect(state().hosts[B]?.connection.status).toBe("open");
    expect(state().sessions[first]?.runStarted).toBe(true);
    expect(state().sessions[second]?.runStarted).toBe(true);
  });
}

beforeEach(async () => {
  useLastChoices.setState(useLastChoices.getInitialState(), true);
  dialing = {};
  saved.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  local = machine("A", "claude");
  remote = machine("B", "codex");
  first = local.createSession("p", "r", { title: "A" }).id;
  second = remote.createSession("p", "r", { title: "B", workspace: { path: "/wt", worktree: true, branch: "fix" } }).id;
  local.startRun(first);
  remote.startRun(second);
  startClients(true);
  await ready();
});

afterEach(() => {
  stopClients();
  vi.unstubAllGlobals();
});

it("多层子 Agent 只给最近的独立委派显示后台和待办，卡片还没到也可以处理，结束不增加未读", async () => {
  const worker = local.createSession("p", "r", { delegatedFrom: { sessionId: first, delegationId: "work" } }).id;
  local.startRun(worker);
  const spawn = (parentSessionId: string) => local.createSession("p", "r", {
    kind: "subagent", readOnly: true, canDelegate: false, parentSessionId, parentItemId: "card",
  }).id;
  const child = spawn(worker);
  const nested = spawn(child);
  const { turn } = local.startTurn(nested, "核对结果", undefined, false);
  await vi.waitFor(() => expect(selectRowStatus(state(), worker)).toBe("background"));
  openSession(nested);
  expect(selectedChat(state())).toBe(worker);
  expect(state().selectedId).toBe(nested);
  expect(selectRowStatus(state(), first)).toBe("idle");
  local.append(nested, { type: "ItemAdded", item: {
    type: "question", id: "confirm", turnId: turn.id, parentItemId: "tool", status: "pending", prompt: "继续吗？",
    options: [], multiSelect: false, allowFreeText: true, secret: false,
  } });
  await vi.waitFor(() => expect(needSource(state(), worker)).toBe(nested));
  expect(pendingCount(state(), worker)).toBe(1);
  expect(selectRowStatus(state(), worker)).toBe("waiting");
  local.endTurn(nested, turn.id, "completed");
  await vi.waitFor(() => expect(selectRowStatus(state(), worker)).toBe("idle"));
  expect(pendingCount(state(), worker)).toBe(0);
});

const overview = { sessionActivity: true, sessionOverview: true, readSync: true, snapshotPaging: true };

it("直连只读摘要，100 个空闲任务不订阅。追平前就结束的任务只通知一次，历史不补弹", async () => {
  stopClients();
  remote = machine("B", "codex", {}, overview);
  const ids = Array.from({ length: 100 }, (_, i) => remote.createSession("p", "r", { title: "任务" + i }).id);
  const [a, b, c] = ids as [string, string, string];
  for (const id of [a, b, c]) remote.startRun(id);
  remote.endTurn(a, remote.startTurn(a, "历史").turn.id, "completed");
  const notify = vi.fn<DesktopBridge["notify"]>();
  vi.stubGlobal("window", { tenon: { notify } });
  vi.stubGlobal("document", { hasFocus: () => true });
  useShell.setState({ notifications: true });
  onTestFinished(() => { useShell.setState({ notifications: false }); });
  startClients(true);
  await vi.waitFor(() => expect(state().sessions[a]?.session).toBeDefined());
  expect(selectRowStatus(state(), a)).toBe("unread");
  expect(requests(remote, "Subscribe")).toEqual([]);
  expect(requests(remote, "GetSnapshot")).toEqual([]);
  openSession(a);
  await vi.waitFor(() => expect(state().sessions[a]?.stream).toBe("live"));
  expect(requests(remote, "GetSnapshot")).toMatchObject([{ sessionId: a, limit: 50 }]);
  expect(requests(remote, "Subscribe")).toMatchObject([{ sessionId: a, cursor: remote.sessions.get(a)!.log.length }]);
  expect(notify).not.toHaveBeenCalled();
  remote.endTurn(b, remote.startTurn(b, "瞬间完成").turn.id, "completed");
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ sessionId: b })));
  expect(notify).toHaveBeenCalledTimes(1);
  expect(state().sessions[b]?.stream).toBe("listed");
  remote.startTurn(c, "长任务");
  await vi.waitFor(() => expect(state().sessions[c]?.stream).toBe("live"));
  expect(selectRowStatus(state(), c)).toBe("running");
  openSession(first);
  await vi.waitFor(() => expect(state().sessions[a]?.stream).toBe("listed"));
  expect(requests(remote, "Subscribe")).toHaveLength(3);
  // 对方刚新建的对话，活动通知可能在刷新后的列表之前到。
  const instant = remote.createSession("p", "r", { title: "新对话" }).id;
  remote.startRun(instant);
  remote.endTurn(instant, remote.startTurn(instant, "完成").turn.id, "completed");
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ sessionId: instant })));
  expect(notify).toHaveBeenCalledTimes(2);
});

function watchInBackground(a: MockDaemon, b?: MockDaemon, queued: string[] = []) {
  const notify = vi.fn<DesktopBridge["notify"]>();
  const badge = vi.fn<(count: number) => void>();
  const wake = vi.fn<() => void>();
  const clients = new Map([[LOCAL_HOST, a], ...(b ? [[B, b] as const] : [])]);
  const monitor = startMonitor(Array.from(clients.keys(), id => ({
    id, name: id, shown: id === LOCAL_HOST, agents: [], readSeq: {}, queued: id === LOCAL_HOST ? queued : [],
  })), {
    language: { preference: "zh", locale: "zh" }, notify, badge, wake, forget: vi.fn<(hostId: string, deleted?: string[]) => void>(),
    open: async (id, route, onLine, onClose) => route === "direct" ? clients.get(id)!.open({ onLine, onClose }, route) : undefined,
    routes: () => false, failure: () => undefined,
  });
  onTestFinished(() => monitor.stop());
  return { monitor, notify, badge, wake };
}

it("关窗接管只订阅目录，重连不补弹，隐藏电脑的提醒不占角标", async () => {
  const a = machine("A", "claude", {}, overview);
  const b = machine("B", "codex", {}, overview);
  const id = a.createSession("p", "r", { title: "本机任务" }).id;
  const other = b.createSession("p", "r", { title: "另一台" }).id;
  a.startRun(id);
  b.startRun(other);
  a.endTurn(id, a.startTurn(id, "已结束").turn.id, "completed");
  const { monitor, notify, badge } = watchInBackground(a, b);
  expect(await monitor.ready).toBe(true);
  expect(monitor.activate()).toBe(true);
  expect(requests(a, "GetSnapshot")).toEqual([]);
  expect(requests(a, "Subscribe")).toEqual([]);
  expect(notify).not.toHaveBeenCalled();
  b.endTurn(other, b.startTurn(other, "后台结束").turn.id, "failed");
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ hostId: B, sessionId: other })));
  expect(badge).toHaveBeenLastCalledWith(0);
  a.endTurn(id, a.startTurn(id, "失败").turn.id, "failed");
  await vi.waitFor(() => expect(badge).toHaveBeenLastCalledWith(1));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
  a.dropConnections();
  await vi.waitFor(() => expect(requests(a, "ListSessions").length).toBeGreaterThan(1));
  expect(notify).toHaveBeenCalledTimes(2);
  expect(requests(a, "GetSnapshot")).toEqual([{ type: "GetSnapshot", sessionId: id, limit: 32 }]);
  expect(requests(a, "Subscribe")).toEqual([]);
});

it("审批交接期间临时转交给上级，最后只提示一次，关窗订阅不自行发队列", async () => {
  const a = machine("A", "claude", {}, overview);
  const id = a.createSession("p", "r", { title: "任务" }).id;
  a.startRun(id);
  const turnId = a.startTurn(id, "审批").turn.id;
  const { monitor, notify, wake } = watchInBackground(a, undefined, [id]);
  expect(await monitor.ready).toBe(true);
  expect(monitor.activate()).toBe(true);
  const approval: ApprovalItem = { type: "approval", id: "a", turnId, parentItemId: "tool", prompt: "确认", status: "pending", options: ["allowOnce"] };
  a.append(id, { type: "ItemAdded", item: approval });
  a.append(id, { type: "ItemUpdated", item: { ...approval, reviewingSession: second } });
  a.append(id, { type: "ItemUpdated", item: approval });
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  a.append(id, { type: "ItemUpdated", item: { ...approval, status: "expired" } });
  a.endTurn(id, turnId, "completed");
  await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
  await monitor.drain();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(requests(a, "SendTurn")).toEqual([]);
});

it("旧后台不能提供活动摘要，或队列已推进时，拒绝交接", async () => {
  const old = watchInBackground(machine("A", "claude"));
  expect(await old.monitor.ready).toBe(false);
  expect(old.monitor.activate()).toBe(false);
  const idle = watchInBackground(machine("A", "claude", {}, overview), undefined, ["gone"]);
  expect(await idle.monitor.ready).toBe(false);
  expect(idle.monitor.activate()).toBe(false);
  expect(idle.wake).not.toHaveBeenCalled();
});

function diskBridge() {
  const files = new Map<string, string>();
  const cache: DesktopBridge["cache"] = async request => {
    if (!("entry" in request)) return;
    const key = JSON.stringify([request.hostId, request.entry]);
    if (request.write === undefined) return files.get(key);
    files.set(key, request.write);
  };
  const bridge = { ...pairingBridge(), cache, listHosts: async () => [{ id: B, name: "B" }] };
  vi.stubGlobal("window", { tenon: bridge });
  return files;
}

it("重启离线先恢复项目、选择、正文和翻页位置；连上后只从已保存的游标补新内容", async () => {
  stopClients();
  remote = machine("B", "codex", {}, overview);
  const id = remote.createSession("p", "r", { title: "长对话" }).id;
  remote.startRun(id);
  const add = (n: number) => remote.append(id, { type: "ItemAdded", item: { type: "notice", id: "n" + n, text: "消息" + n, status: "completed" } });
  for (let i = 0; i < 125; i++) add(i);
  const cursor = remote.sessions.get(id)!.log.length;
  const files = diskBridge();
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.session).toBeDefined());
  openSession(id);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  expect(state().sessions[id]!.items).toHaveLength(50);
  await Promise.all([loadEarlier(id), loadEarlier(id)]);
  expect(state().sessions[id]).toMatchObject({ before: "n25", cursor });
  expect(requests(remote, "GetSnapshot")).toHaveLength(2);
  stopClients();
  expect(files.has(JSON.stringify([B, "list"]))).toBe(true);
  const delayed = Promise.withResolvers<void>();
  dialing = { direct: delayed.promise, relay: delayed.promise };
  remote.received.length = 0;
  add(125);
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.items.length).toBe(100));
  expect(state().selectedId).toBe(id);
  expect(state().hosts[B]?.projects[0]?.name).toBe("B");
  expect(state().sessions[id]).toMatchObject({ stream: "listed", cursor, before: "n25" });
  expect(requests(remote, "Subscribe")).toHaveLength(0);
  delayed.resolve();
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  expect(requests(remote, "Subscribe")).toMatchObject([{ sessionId: id, cursor }]);
  expect(requests(remote, "GetSnapshot")).toEqual([]);
  expect(state().sessions[id]?.items).toHaveLength(101);
  await loadEarlier(id);
  expect(state().sessions[id]?.items.map(item => item.id)).toEqual(Array.from({ length: 126 }, (_, n) => "n" + n));
  expect(state().sessions[id]?.before).toBeUndefined();
  expect(state().sessions[id]?.cursor).toBe(cursor + 1);
  // 对方回到较老的备份，不能沿用超出水位的游标。
  stopClients();
  remote.sessions.get(id)!.log.pop();
  remote.received.length = 0;
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  expect(requests(remote, "Subscribe")).toMatchObject([{ cursor: cursor + 1 }, { cursor }]);
  expect(requests(remote, "GetSnapshot")).toMatchObject([{ limit: 50 }]);
  expect(state().sessions[id]?.items).toHaveLength(50);
});

it("缓存里仍在等的审批不能操作，排队的消息在重连追平之后只发一次", async () => {
  stopClients();
  remote = machine("B", "codex", {}, overview);
  const id = remote.createSession("p", "r", { title: "待审" }).id;
  remote.startRun(id);
  const { turn } = remote.startTurn(id, "取得权限", undefined, false);
  remote.append(id, { type: "ItemAdded", item: { type: "tool", id: "tool", turnId: turn.id, title: "读取",
    kind: "read", rawInput: {}, status: "pending", locations: [],
    content: [{ type: "ref", title: "图像", uri: "data:image/png;base64,AA==", mimeType: "image/png" }] } });
  remote.append(id, { type: "ItemAdded", item: { type: "approval", id: "ask", turnId: turn.id,
    parentItemId: "tool", prompt: "批准读取", status: "pending", options: ["allowOnce", "deny"] } });
  for (let i = 0; i < 55; i++) remote.append(id, { type: "ItemAdded", item: {
    type: "notice", id: "n" + i, text: String(i), status: "completed",
  } });
  const files = diskBridge();
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  expect(state().selectedId).toBeNull();
  expect(state().sessions[id]?.pendingRequests).toEqual(["ask"]);
  openSession(id);
  setInput(id, { text: "下一步", mentions: [] });
  await sendInput(id, true);
  setInput(id, { text: "未发送草稿", mentions: [] });
  stopClients();
  const body = files.get(JSON.stringify([B, { sessionId: id }]))!;
  expect(body).not.toContain("data:image");
  expect(body).not.toContain("未发送草稿");
  expect(JSON.parse(body).slice).not.toHaveProperty("stream");
  remote.endTurn(id, turn.id, "completed");
  const delayed = Promise.withResolvers<void>();
  dialing = { direct: delayed.promise, relay: delayed.promise };
  remote.received.length = 0;
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.pendingRequests).toEqual(["ask"]));
  expect(state().hosts[B]?.outbox[id]?.items).toHaveLength(1);
  expect(state().hosts[B]?.inputs[id]?.text).toBe("未发送草稿");
  await decideApproval(id, "ask", "allowOnce");
  await markRead(id);
  expect(requests(remote, "DecideApproval")).toHaveLength(0);
  expect(requests(remote, "SendTurn")).toHaveLength(0);
  expect(requests(remote, "UpdateSession")).toHaveLength(0);
  delayed.resolve();
  await vi.waitFor(() => expect(requests(remote, "SendTurn")).toMatchObject([{ sessionId: id, text: "下一步" }]));
  expect(requests(remote, "DecideApproval")).toHaveLength(0);
  expect(state().sessions[id]?.pendingRequests).toEqual([]);
  expect(state().hosts[B]?.inputs[id]?.text).toBe("未发送草稿");
});

it("本地时间线已损坏时不用孤立的游标，重新获取首屏", async () => {
  stopClients();
  remote = machine("B", "codex", {}, overview);
  const id = remote.createSession("p", "r", { title: "损坏" }).id;
  remote.startRun(id);
  remote.endTurn(id, remote.startTurn(id, "不能丢的内容").turn.id, "completed");
  const files = diskBridge();
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.session).toBeDefined());
  openSession(id);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  stopClients();
  const key = JSON.stringify([B, { sessionId: id }]);
  const broken = JSON.parse(files.get(key)!);
  broken.slice.items = [{ id: "broken" }];
  files.set(key, JSON.stringify(broken));
  remote.received.length = 0;
  startClients(false);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  expect(requests(remote, "GetSnapshot")).toMatchObject([{ sessionId: id, limit: 50 }]);
  expect(state().sessions[id]!.items).toMatchObject([{ text: "不能丢的内容" }]);
});

it("离线打开分叉原文，重连后补订目录外的已归档会话，预览退出时释放", async () => {
  stopClients();
  remote = machine("B", "codex", {}, overview);
  const original = remote.createSession("p", "r", { title: "原文" }).id;
  remote.startRun(original);
  remote.endTurn(original, remote.startTurn(original, "历史内容").turn.id, "completed");
  remote.update(original, { ...remote.sessions.get(original)!.session, archived: true });
  remote.createSession("p", "r", { title: "分叉" });
  diskBridge();
  startClients(false);
  await vi.waitFor(() => expect(state().hosts[B]?.catalog).toBe("current"));
  stopClients();
  const delayed = Promise.withResolvers<void>();
  dialing = { direct: delayed.promise, relay: delayed.promise };
  startClients(false);
  await vi.waitFor(() => expect(state().hosts[B]?.catalog).toBe("cached"));
  const close = watchSession(original, B);
  expect(state().sessionOrder).not.toContain(original);
  delayed.resolve();
  await vi.waitFor(() => expect(state().sessions[original]?.stream).toBe("live"));
  expect(state().sessions[original]?.items).toMatchObject([{ text: "历史内容" }]);
  close?.();
  expect(state().sessions[original]?.stream).toBe("listed");
});

it("基础中继没有完整摘要时，切走仍能看到已派出任务的后台状态，完成才退订", async () => {
  stopClients();
  remote = machine("B", "codex", {}, { sessionActivity: true, snapshotPaging: true, relayService: true }, true);
  const id = remote.createSession("p", "r", { title: "已委派" }).id;
  remote.startRun(id);
  const card: DelegationItem = {
    type: "delegation", id: "card", status: "running", task: "check", notification: "none",
    delegation: { type: "Delegation", id: "d", rootSessionId: id, parentSessionId: id, childSessionId: "child",
      depth: 1, state: "running", revision: 0, deviceId: "B", projectId: "p", runtimeId: "r" },
  };
  remote.append(id, { type: "ItemAdded", item: card });
  startClients(true);
  await vi.waitFor(() => expect(state().sessions[id]?.session).toBeDefined());
  openSession(id);
  await vi.waitFor(() => expect(selectRowStatus(state(), id)).toBe("background"));
  openSession(first);
  expect(selectRowStatus(state(), id)).toBe("background");
  remote.append(id, { type: "ItemUpdated", item: { ...card, status: "cancelled",
    delegation: { ...card.delegation, state: "cancelled", revision: 1 } } });
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("listed"));
  expect(selectRowStatus(state(), id)).toBe("idle");
});

it("基础中继不加载所有历史，切走的活动对话和从没打开的对话仍能提示审批", async () => {
  stopClients();
  remote = machine("B", "codex", {}, { sessionActivity: true, snapshotPaging: true, relayService: true }, true);
  const open = remote.createSession("p", "r", { title: "已打开" }).id;
  const other = remote.createSession("p", "r", { title: "未打开" }).id;
  const idle = remote.createSession("p", "r", { title: "空闲" }).id;
  for (const id of [open, other, idle]) remote.startRun(id);
  startClients(true);
  await vi.waitFor(() => expect(state().sessions[idle]?.session?.title).toBe("空闲"));
  expect(requests(remote, "GetSnapshot")).toEqual([]);
  openSession(open);
  await vi.waitFor(() => expect(state().sessions[open]?.stream).toBe("live"));
  const a = remote.startTurn(open, "已打开").turn.id;
  await vi.waitFor(() => expect(state().sessions[open]?.activeTurnId).toBe(a));
  openSession(first);
  const b = remote.startTurn(other, "未打开").turn.id;
  await vi.waitFor(() => expect(selectRowStatus(state(), other)).toBe("running"));
  for (const [id, turnId] of [[open, a], [other, b]] as const) {
    remote.append(id, { type: "ItemAdded", item: { type: "approval", id: "ask", turnId, parentItemId: "tool",
      prompt: "审批", status: "pending", options: ["allowOnce", "deny"] } });
    await vi.waitFor(() => expect(state().sessions[id]?.pendingRequests).toEqual(["ask"]));
    expect(selectRowStatus(state(), id)).toBe("waiting");
  }
  expect(requests(remote, "GetSnapshot")).toMatchObject([{ sessionId: open, limit: 50 }, { sessionId: other, limit: 50 }]);
});

it("通知只发实时结果，重连补齐的历史、前台对话和子任务完成都不发", async () => {
  const notify = vi.fn<DesktopBridge["notify"]>();
  vi.stubGlobal("window", { tenon: { notify } });
  vi.stubGlobal("document", { hasFocus: () => true });
  useShell.setState({ notifications: true });
  onTestFinished(() => { useShell.setState({ notifications: false }); });
  const finish = (daemon: MockDaemon, id: string) => daemon.endTurn(id, daemon.startTurn(id, "测试").turn.id, "completed");
  openSession(first);
  finish(local, first);
  setMockOnline(B, false);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.status).toBe("reconnecting"));
  finish(remote, second);
  setMockOnline(B, true);
  await vi.waitFor(() => expect(state().sessions[second]).toMatchObject({ stream: "live", lastTurn: { status: "completed" } }));
  local.update(first, { ...local.sessions.get(first)!.session, kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: second, parentItemId: "tool" });
  openSession(second);
  finish(local, first);
  await vi.waitFor(() => expect(state().sessions[first]!.cursor).toBe(local.sessions.get(first)!.log.length));
  expect(state().sessions[first]!.session?.parentSessionId).toBe(second);
  expect(notify).not.toHaveBeenCalled();
  openSession(first);
  finish(remote, second);
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith({ sessionId: second, hostId: B, seq: expect.any(Number), title: "B", body: "这一轮已完成。" }));
  expect(notify).toHaveBeenCalledTimes(1);
  const { turn } = remote.startTurn(second, "结果");
  remote.append(second, { type: "ItemAdded", item: {
    type: "agentMessage", id: "reply", turnId: turn.id, status: "completed", text: "## 已完成\n**12 项**测试通过",
  } });
  remote.endTurn(second, turn.id, "completed");
  await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith({ sessionId: second, hostId: B, seq: expect.any(Number), title: "B", body: "已完成 12 项测试通过" }));
});

it("上级审核转给人只弹一次，提问卡更新和轮次结束不重复弹", async () => {
  const notify = vi.fn<DesktopBridge["notify"]>();
  vi.stubGlobal("window", { tenon: { notify } });
  useShell.setState({ notifications: true });
  onTestFinished(() => { useShell.setState({ notifications: false }); });
  const turnId = local.startTurn(first, "测试").turn.id;
  const approval: ApprovalItem = { type: "approval", id: "a", turnId, parentItemId: "tool", prompt: "审批", status: "pending", options: ["allowOnce"] };
  local.append(first, { type: "ItemAdded", item: approval });
  local.append(first, { type: "ItemUpdated", item: { ...approval, reviewingSession: second } });
  local.append(first, { type: "ItemUpdated", item: approval });
  local.append(first, { type: "ItemUpdated", item: approval });
  await vi.waitFor(() => expect(notify).toHaveBeenCalled());
  local.append(first, { type: "ItemUpdated", item: { ...approval, status: "expired" } });
  const item: QuestionBatchItem = {
    type: "questionBatch", id: "b", turnId, status: "pending",
    questions: [{ title: "环境", question: "在哪运行？", options: [{ label: "A", description: "本机" }, { label: "B", description: "远端" }] }],
  };
  local.append(first, { type: "ItemAdded", item });
  local.append(first, { type: "ItemUpdated", item });
  local.endTurn(first, turnId, "completed");
  await vi.waitFor(() => expect(state().sessions[first]!.lastTurn?.status).toBe("completed"));
  expect(notify.mock.calls.map(([notice]) => notice.body)).toEqual(["是否批准：审批", "在哪运行？"]);
});

it("两台同时在线，相同项目、仓库和 Runtime ID 按归属读取，会话工作区优先", async () => {
  expect(state().sessionOrder.toSorted()).toEqual([first, second].sort());
  expect(sessionHost(state(), second)?.features.lanControl).toBe(false);
  expect(sessionHost(state(), first)?.features.lanControl).toBe(true);
  expect(sessionProject(state(), first)?.path).toBe("/A");
  expect(sessionProject(state(), second)?.path).toBe("/B");
  expect(sessionRuntimeLabel(state(), first)).toBe("Claude");
  expect(sessionRuntimeLabel(state(), second)).toBe("Codex");
  expect(sessionBranch(state(), first)).toBe("A-main");
  expect(sessionBranch(state(), second)).toBe("fix");
  remote.update(second, { ...remote.sessions.get(second)!.session, workspace: { path: "/wt", worktree: true } });
  await vi.waitFor(() => expect(sessionBranch(state(), second)).toBeUndefined());
  expect(sessionBranch(state(), first)).toBe("A-main");
});

it("@ 包含只有入站连接的电脑和它的无项目会话，选项目仍只查出站", async () => {
  stopClients();
  remote = machine("B", "codex", {
    ListRemoteProjects: ({ linked }) => ({ type: "RemoteProjects", computers: linked ? [{ peerId: A, name: "A", state: "online", projects: [] }] : [] }),
  }, { remoteProjects: true, resourceAccess: true });
  second = remote.createSession("p", "r", { title: "B" }).id;
  remote.startRun(second);
  startClients(true);
  await ready();
  selectSession(second);
  expect((await listComputers(B)).computers).toEqual([]);
  const { computers } = await listComputers(B, { mentions: true });
  const candidates = () => remoteMentions(state(), computers, [LOCAL_HOST, B], []).map(s => s.id);
  expect(candidates()).toEqual([first]);
  const host = state().hosts.local;
  updateHost(LOCAL_HOST, { projects: [{ ...host.projects[0]!, kind: "scratch" }] });
  expect(candidates()).toEqual([]);
  updateHost(LOCAL_HOST, { features: { ...host.features, resourceAccess: true } });
  expect(candidates()).toEqual([first]);
});

it("列表刚读到的分支和活动时间不被历史创建、更新事件盖回，实时变更仍生效", async () => {
  stopClients();
  // 只取一次列表，确保后面的更新来自实时事件。
  remote = machine("B", "codex", {
    ListSessions: () => ({ type: "ListSessionsResult", sessions: [remote.sessions.get(second)!.session] }),
  });
  second = remote.createSession("p", "r", { workspace: { path: "/wt", worktree: true, branch: "fix" } }).id;
  remote.startRun(second);
  const record = remote.sessions.get(second)!;
  remote.update(second, { ...record.session, title: "已改名", updatedAt: 100 });
  // 对应 daemon 在读列表时重算工作区、在轮次结束时更新活动时间，均不会回写旧事件。
  record.session = { ...record.session, updatedAt: 200, workspace: { path: "/wt", worktree: true, branch: "new" } };
  startClients(true);
  await ready();
  await vi.waitFor(() => expect(state().sessions[second]?.cursor).toBe(record.log.length));
  expect(sessionBranch(state(), second)).toBe("new");
  expect(state().sessions[second]?.session?.updatedAt).toBe(200);
  remote.update(second, { ...record.session, updatedAt: 300, workspace: { path: "/wt", worktree: true } });
  await vi.waitFor(() => expect(state().sessions[second]?.cursor).toBe(record.log.length));
  expect(sessionBranch(state(), second)).toBeUndefined();
  expect(state().sessions[second]?.session?.updatedAt).toBe(300);
  expect(requests(remote, "ListSessions")).toHaveLength(1);
});

it("改名、无人值守和发消息按会话路由，不依赖正在看的任务", async () => {
  openSession(first);
  await renameSession(second, "B2");
  await setUnattended(second, true);
  setInput(second, { text: "发给 B", mentions: [] });
  await sendInput(second);
  expect(remote.sessions.get(second)?.session).toMatchObject({ title: "B2", titleSource: "user", unattended: true });
  expect(requests(remote, "SendTurn")).toMatchObject([{ sessionId: second, text: "发给 B" }]);
  for (const command of ["UpdateSession", "SetUnattended", "SendTurn"] as const) expect(requests(local, command)).toHaveLength(0);
  expect(state().selectedId).toBe(first);
  expect(state().hosts.local.readSeq[first]).toBeUndefined();
  expect(state().hosts[B]?.readSeq[first]).toBeUndefined();
});

it("一台离线时列表和事件水位保留，另一台继续收发，恢复后只补订离线电脑", async () => {
  openSession(second);
  const cursor = state().sessions[second]!.cursor;
  setMockOnline(B, false);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.status).toBe("reconnecting"));
  expect(state().sessionOrder).toContain(second);
  expect(sessionProject(state(), second)?.name).toBe("B");
  expect(state().hosts[B]?.runtimes[0]?.harness).toBe("codex");
  expect(state().hosts.local.connection.status).toBe("open");
  expect(canAddProject(state(), B)).toBe(false);
  await renameSession(first, "A2");
  remote.update(second, { ...remote.sessions.get(second)!.session, title: "断线期间" });
  expect(state().sessions[first]?.session?.title).toBe("A2");
  expect(state().sessions[second]?.session?.title).toBe("B");
  setMockOnline(B, true);
  await ready();
  await vi.waitFor(() => expect(state().sessions[second]?.session?.title).toBe("断线期间"));
  expect(requests(remote, "Subscribe").at(-1)).toMatchObject({ sessionId: second, cursor });
  expect(requests(local, "Subscribe")).toHaveLength(1);
  expect(state().selectedId).toBe(second);
});

it("按电脑隔离新任务输入、配置和待发队列，重启恢复后仍只发给选中的电脑", async () => {
  setInput("$draft", { text: "本机文本", mentions: [] });
  setDraft({ config: { modelId: "a" } });
  newDraft({ hostId: B, projectId: "p" });
  expect(state().draft).toMatchObject({ hostId: B, projectId: "p", runtimeId: "r" });
  expect(state().draft.config).toBeUndefined();
  setInput("$draft", { text: "远端文本", mentions: [] });
  flushInputs();
  startClients(true);
  await ready();
  expect(state().hosts.local.inputs.$draft?.text).toBe("本机文本");
  expect(state().hosts[B]?.inputs.$draft?.text).toBe("远端文本");
  newDraft({ hostId: B });
  await sendInput("$draft");
  const id = state().selectedId!;
  expect(sessionHost(state(), id)?.id).toBe(B);
  expect(requests(local, "CreateSession")).toHaveLength(0);
  expect(requests(remote, "CreateSession")).toEqual([{ type: "CreateSession", projectId: "p", runtimeId: "r" }]);
  await vi.waitFor(() => expect(state().sessions[id]?.session?.titleSource).toBe("prompt"));
  setInput(id, { text: "第二句", mentions: [] });
  await sendInput(id, true);
  expect(state().hosts[B]?.outbox[id]?.items[0]?.text).toBe("第二句");
  expect(state().hosts.local.outbox[id]).toBeUndefined();
  expect(state().hosts.local.inputs.$draft?.text).toBe("本机文本");
});

it("已连接的委派直接往返，未配对时提示连接；移除 B 后本机继续使用", async () => {
  const card: DelegationItem = {
    type: "delegation", id: "card", status: "running", task: "check", notification: "after_turn",
    delegation: { type: "Delegation", id: "d", rootSessionId: first, parentSessionId: first, childSessionId: second,
      depth: 1, state: "running", revision: 0, deviceId: "B", projectId: "p", runtimeId: "r", targetPeerId: B },
  };
  openSession(first);
  openDelegation(card);
  expect(state().selectedId).toBe(second);
  openDelegatedFrom({ peerId: A, deviceId: "A", sessionId: first, delegationId: "d" });
  expect(state().selectedId).toBe(first);
  expect(requests(remote, "Subscribe")).toHaveLength(1);
  await removeHost(B);
  expect(state().hosts[B]).toBeUndefined();
  expect(state().sessionOrder).toEqual([first]);
  expect(state().sessions[second]).toBeUndefined();
  openDelegation(card);
  expect(state().connectHost).toMatchObject({ hostId: B, sessionId: second, role: "target" });
  openPeerSession(second, LOCAL_HOST, B, undefined, "approval2");
  expect(state().connectHost).toMatchObject({ hostId: B, name: "另一台电脑", sessionId: second, itemId: "approval2" });
  expect(state().selectedId).toBe(first);
  expect(state().hosts.local.connection.status).toBe("open");
});

it("relay 第一次开启要地址和令牌，换地址要重填令牌，停下后可以重试，令牌不进状态和本地存储", async () => {
  const url = "wss://relay.example.com";
  const token = "wrong-" + "t".repeat(32);
  const refused = (code: string) => ({ error: { type: "CommandError", code } });
  const settled = (status: object) => vi.waitFor(async () => expect(await getRelayStatus()).toMatchObject(status), { timeout: 3000 });
  expect(await getRelayStatus()).toEqual({ type: "RelayStatus", enabled: false });
  await expect(setRelay({ enabled: true })).rejects.toMatchObject(refused("RelayNotConfigured"));
  await expect(setRelay({ enabled: true, url })).rejects.toMatchObject(refused("RelayTokenRequired"));
  expect(await setRelay({ enabled: true, url, accessToken: token })).toMatchObject({ enabled: true, url, state: "connecting" });
  await settled({ state: "stopped", reason: "unauthorized" });
  expect(state().hosts.local.relayStatus).toMatchObject({ state: "stopped" });
  expect(await setRelay({ enabled: true })).toMatchObject({ state: "connecting" });
  await setRelay({ enabled: true, url, accessToken: "t".repeat(32) });
  await settled({ state: "online" });

  // 没开内网也能邀请，链接里只有 relay。
  const { searchParams } = new URL((await createPairingOffer()).link);
  expect([searchParams.get("relay"), searchParams.has("addr")]).toEqual([url, false]);

  await expect(setRelay({ enabled: true, url: "wss://other.example.com" })).rejects.toMatchObject(refused("RelayTokenRequired"));
  expect(await setRelay({ enabled: false })).toEqual({ type: "RelayStatus", enabled: false, url });
  await expect(createPairingOffer()).rejects.toMatchObject(refused("LanDisabled"));
  expect(await setRelay({ enabled: true })).toMatchObject({ url, state: "connecting" });
  expect(requests(remote, "SetRelay")).toHaveLength(0);
  expect(JSON.stringify([useApp.getState(), ...saved])).not.toContain("t".repeat(32));
});

it("内网开关、邀请、信任与撤销走本机，读目录、添加项目和自动命名按指定电脑操作", async () => {
  newDraft({ hostId: B });
  expect((await getLanStatus()).enabled).toBe(false);
  expect((await setLanEnabled(true)).enabled).toBe(true);
  expect((await createPairingOffer()).link).toMatch(/^tenon:\/\/pair/);
  const [client] = await listTrustedClients();
  await revokeTrustedClient(client!.clientId);
  expect(state().hosts.local.trustedClients).toEqual([]);
  expect((await setLanEnabled(false)).enabled).toBe(false);
  expect(requests(remote, "SetLanEnabled")).toHaveLength(0);
  expect((await listDirectory(B)).path).toBe("/Users/demo");
  const folder = (await listDirectory(B, "/Users/demo/Developer")).directories[0]!;
  expect(folder.isGitRepository).toBe(true);
  const project = await addProject(B, folder.path);
  expect(state().hosts[B]?.projects).toContainEqual(project);
  expect(state().hosts.local.projects).toHaveLength(1);
  expect(state().draft).toMatchObject({ hostId: B, projectId: project.id });
  expect((await getAssistSettings(LOCAL_HOST)).title.mode).toBe("auto");
  const title = { mode: "model" as const, runtimeId: "r", model: "small" };
  await setAssistSettings(B, { title });
  expect((await getAssistSettings(B)).title).toEqual(title);
  expect(state().hosts.local.assistSettings?.title.mode).toBe("auto");
  expect(state().hosts[B]?.assistSettings?.title).toEqual(title);
  expect(requests(local, "ListDirectory")).toHaveLength(0);
  expect(requests(local, "AddProject")).toHaveLength(0);
});

it("首次连接 B 失败也能使用本机，B 恢复后独自初始化", async () => {
  setMockOnline(B, false);
  startClients(true);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.detail).toBe("Mock daemon offline"));
  expect(state().hosts.local.connection.status).toBe("open");
  expect(state().sessionOrder).toEqual([first]);
  const attempts = requests(local, "ListProjects").length;
  setMockOnline(B, true);
  await ready();
  expect(requests(local, "ListProjects")).toHaveLength(attempts);
});

it.each(["$draft", "$agent"])("创建期间增删附件，%s 只留下新加的附件，首条消息仍用点击时的快照", async key => {
  newDraft({ hostId: B });
  setInput(key, { text: "  参考 @B  ", mentions: [{ id: second, title: "B" }] });
  attachFiles(key, [new File(["a"], "a"), new File(["b"], "b")]);
  await vi.waitFor(() => expect(Object.keys(uploads.getState())).toHaveLength(0));
  const original = state().hosts[B]!.inputs[key]!.attachments!.map(file => file.id);
  const sent = sendInput(key);
  removeAttachment(key, original[0]!);
  attachFiles(key, [new File(["c"], "c")]);
  // 引用选择器可能回写内容相同的新数组。
  setInput(key, { text: "  参考 @B  ", mentions: [{ id: second, title: "B" }] });
  newDraft({ hostId: LOCAL_HOST });
  setInput(key, { text: "本机", mentions: [] });
  await sent;
  await vi.waitFor(() => expect(Object.keys(uploads.getState())).toHaveLength(0));
  expect(requests(remote, "SendTurn")).toMatchObject([{ text: "参考 @B", references: [second], attachments: original }]);
  expect(state().selectedId).toBeNull();
  expect(state().hosts.local.inputs[key]?.text).toBe("本机");
  expect(state().hosts[B]!.inputs[key]).toMatchObject({ text: "", mentions: [], attachments: [{ name: "c" }] });
  expect(JSON.parse(saved.get("tenon:inputs:" + B)!)[key]).toEqual(state().hosts[B]!.inputs[key]);
});

it("创建期间移除最后一个附件，发送后没有残留草稿", async () => {
  const key = "$draft";
  setInput(key, { text: "第一句", mentions: [] });
  attachFiles(key, [new File(["a"], "a")]);
  await vi.waitFor(() => expect(Object.keys(uploads.getState())).toHaveLength(0));
  const file = state().hosts.local.inputs[key]!.attachments![0]!;
  const sent = sendInput(key);
  removeAttachment(key, file.id);
  await sent;
  expect(requests(local, "SendTurn")).toMatchObject([{ text: "第一句", attachments: [file.id] }]);
  expect(state().hosts.local.inputs[key]).toBeUndefined();
  expect(JSON.parse(saved.get("tenon:inputs:local")!)[key]).toBeUndefined();
});

it("创建失败时保留文字和等待期间增删后的附件", async () => {
  vi.spyOn(local, "createSession").mockImplementationOnce(() => { throw commandError("SessionBusy", "Busy"); });
  const key = "$draft";
  setInput(key, { text: "保留", mentions: [] });
  const sent = sendInput(key);
  attachFiles(key, [new File(["a"], "a")]);
  await sent;
  await vi.waitFor(() => expect(Object.keys(uploads.getState())).toHaveLength(0));
  expect(requests(local, "CreateSession")).toHaveLength(1);
  expect(requests(local, "SendTurn")).toHaveLength(0);
  expect(state().hosts.local.inputs[key]).toMatchObject({ text: "保留", attachments: [{ name: "a" }] });
});

it("创建期间在同一台电脑打开新草稿，不清除新文字或切走焦点", async () => {
  setInput("$draft", { text: "旧内容", mentions: [] });
  const sent = sendInput("$draft");
  newDraft();
  setInput("$draft", { text: "参考 @A", mentions: [{ id: first, title: "A" }] });
  await sent;
  expect(state().selectedId).toBeNull();
  expect(state().hosts.local.inputs.$draft).toEqual({ text: "参考 @A", mentions: [{ id: first, title: "A" }], target: { projectId: "p", runtimeId: "r" } });
  expect(requests(local, "SendTurn")).toMatchObject([{ text: "旧内容" }]);
});

it("创建任务回包时已经在另一台写草稿，保留新内容和焦点，原消息只发一次", async () => {
  newDraft({ hostId: B });
  setInput("$draft", { text: "只发给 B", mentions: [] });
  const sent = sendInput("$draft");
  newDraft({ hostId: LOCAL_HOST });
  setInput("$draft", { text: "继续在 A 写", mentions: [] });
  await sent;
  expect(state().selectedId).toBeNull();
  expect(state().hosts.local.inputs.$draft?.text).toBe("继续在 A 写");
  expect(state().hosts[B]?.inputs.$draft).toBeUndefined();
  expect(requests(remote, "SendTurn")).toMatchObject([{ text: "只发给 B" }]);
  expect(requests(local, "SendTurn")).toHaveLength(0);
});

function installProbe(daemon: MockDaemon, name: string) {
  daemon.setPlugin("probe", {
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "probe", name, version: "1.0.0", api: 1, entry: "index.mjs", contributes: { panels: [{ id: "list", title: name, icon: "list", kind: "native" }] } },
  });
}

const probeView = { pluginId: "probe", viewId: "list" };
const probeTitle = (hostId: string) => {
  const content = state().hosts[hostId]?.pluginViews[viewKey(probeView)]?.content;
  return content?.type === "list" ? content.items[0]?.title : undefined;
};

it("同 ID 的插件列表、视图及运行时增量只更新推送来源", async () => {
  for (const [daemon, name] of [[local, "Local"], [remote, "Remote"]] as const) {
    installProbe(daemon, name);
    daemon.setPluginView("probe", "list", { type: "list", items: [{ id: "a", title: name }] });
  }
  for (const id of [LOCAL_HOST, B]) watchPluginView(id, probeView);
  await vi.waitFor(() => expect([probeTitle(LOCAL_HOST), probeTitle(B)]).toEqual(["Local", "Remote"]));
  remote.setPluginView("probe", "list", { type: "list", items: [{ id: "a", title: "Changed" }] });
  remote.setRuntime({ ...remote.runtimes[0]!, cliVersion: "2" });
  await vi.waitFor(() => expect(probeTitle(B)).toBe("Changed"));
  expect(probeTitle(LOCAL_HOST)).toBe("Local");
  expect(state().hosts.local.plugins[0]?.manifest.name).toBe("Local");
  expect(state().hosts[B]?.plugins[0]?.manifest.name).toBe("Remote");
  expect(state().hosts.local.runtimes[0]?.cliVersion).toBeUndefined();
  expect(state().hosts[B]?.runtimes[0]?.cliVersion).toBe("2");
});

it("重连只恢复本机仍在看的插件视图，不重订已关闭的视图或其他电脑的视图", async () => {
  for (const daemon of [local, remote]) {
    installProbe(daemon, "Probe");
    daemon.setPluginView("probe", "list", { type: "list", items: [{ id: "a", title: "before" }] });
  }
  const [stop] = [LOCAL_HOST, B].map((id) => watchPluginView(id, probeView));
  await vi.waitFor(() => expect([probeTitle(LOCAL_HOST), probeTitle(B)]).toEqual(["before", "before"]));
  local.dropConnections();
  await vi.waitFor(() => expect(state().hosts.local.connection.status).toBe("reconnecting"));
  local.setPluginView("probe", "list", { type: "list", items: [{ id: "a", title: "after" }] });
  await ready();
  await vi.waitFor(() => expect(probeTitle(LOCAL_HOST)).toBe("after"));
  expect(requests(remote, "GetPluginView")).toHaveLength(1);
  stop!();
  const count = requests(local, "GetPluginView").length;
  local.dropConnections();
  await vi.waitFor(() => expect(state().hosts.local.connection.status).toBe("reconnecting"));
  await ready();
  expect(requests(local, "GetPluginView")).toHaveLength(count);
});

function pairingBridge(pending?: PendingPeer) {
  const host = { id: B, name: "B" };
  const bridge = {
    listHosts: async () => pending ? [host] : [], onHostsChanged: () => () => {}, removeHost: async () => {},
    saveRoutes: vi.fn<DesktopBridge["saveRoutes"]>(async () => true),
    pairHost: async (updateId) => {
      pending = { ...host, updateId, deviceId: "B", addresses: ["127.0.0.1:1"], restoreOutbound: true };
      return { ok: true, host };
    },
    takePendingPeer: vi.fn<DesktopBridge["takePendingPeer"]>(async () => {
      const next = pending;
      if (pending) pending = { ...pending, restoreOutbound: false };
      return next;
    }),
    finishPeer: vi.fn<DesktopBridge["finishPeer"]>(async (_id, updateId) => {
      if (updateId === pending?.updateId) pending = undefined;
    }),
  } satisfies Partial<DesktopBridge>;
  vi.stubGlobal("window", { tenon: bridge });
  return bridge;
}

it("WSL 的项目和 Agent 通过本机管道加载，不建立网络配对或授权，断开不影响 Windows", async () => {
  stopClients();
  const id = "wsl:3f75f7b4-a605-413a-9da7-e3a3df968563";
  const bridge = pairingBridge();
  bridge.listHosts = async () => [{ id, name: "WSL · Ubuntu" }];
  local = machine("Windows", "claude");
  remote = machine("Ubuntu", "codex");
  startClients(false);
  await vi.waitFor(() => expect(state().hosts[id]?.projects[0]?.path).toBe("/Ubuntu"));
  expect(state().hosts[id]?.runtimes[0]?.harness).toBe("codex");
  expect(state().hosts.local.runtimes[0]?.harness).toBe("claude");
  expect(bridge.takePendingPeer).not.toHaveBeenCalled();
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(0);
  expect(requests(remote, "BindDelegationPeer")).toHaveLength(0);
  await removeHost(id);
  expect(state().hosts[id]).toBeUndefined();
  expect(state().hosts.local.connection.status).toBe("open");
});

it("同一来源的授权按点击顺序逐个修改，单次失败不拦住下一次", async () => {
  stopClients();
  const seen: (boolean | undefined)[] = [];
  local = machine("A", "claude", {
    SetPeerGrant: ({ enabled }) => {
      seen.push(enabled);
      if (seen.length === 2) throw commandError("NotFound", "Unknown delegation source");
      return { type: "PeerGrant", peerId: B, enabled: enabled!, access: "full", projectOverrides: [], policyRevision: seen.length };
    },
  });
  startClients(true);
  await vi.waitFor(() => expect(state().hosts.local.connection.status).toBe("open"));
  const results = await Promise.allSettled([false, true, false].map((enabled) => setPeerGrant(B, enabled)));
  expect(results.map(item => item.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  expect(seen).toEqual([false, true, false]);
});

it("登记已生效但回包前断线，补做保留此后手动关闭的出站", async () => {
  stopClients();
  let interrupted = false;
  local = machine("A", "claude", {
    RegisterPeerTarget: ({ peerId, deviceId, name }) => {
      if (!interrupted) {
        interrupted = true;
        local.dropConnections();
        return { type: "PeerTarget", peerId, deviceId, name, state: "connecting", outboundEnabled: true };
      }
      return { type: "PeerTarget", peerId, deviceId, name, state: "disabled", outboundEnabled: false };
    },
  });
  remote = machine("B", "codex", {
    BindDelegationPeer: ({ daemonPublicKey }) => ({ type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" }),
  });
  const bridge = pairingBridge();
  startClients(false);
  await pairHost("invite");
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "invite", false), 3000);
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(2);
  expect(requests(local, "SetPeerEnabled")).toHaveLength(0);
  expect(state().hosts.local.peers[0]?.outboundEnabled).toBe(false);
});

it("等待远端关联期间本机重连，迟到的回复不能在新连接上重新打开出站", async () => {
  stopClients();
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  const target: PeerTarget = { type: "PeerTarget", peerId: B, deviceId: "B", name: "B", state: "disabled", outboundEnabled: false };
  local = machine("A", "claude", {
    RegisterPeerTarget: () => target,
    SetPeerEnabled: ({ enabled }) => ({ ...target, outboundEnabled: enabled }),
  });
  remote = machine("B", "codex", {
    BindDelegationPeer: async ({ daemonPublicKey }) => {
      await reply;
      return { type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" };
    },
  });
  const bridge = pairingBridge();
  startClients(false);
  await pairHost("invite");
  await vi.waitFor(() => expect(requests(remote, "BindDelegationPeer")).toHaveLength(1));
  local.dropConnections();
  await vi.waitFor(() => expect(requests(local, "ListPeers")).toHaveLength(2), 3000);
  release();
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "invite", false));
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(1);
  expect(requests(local, "SetPeerEnabled")).toHaveLength(0);
});

it("关联途中从 relay 换到直连，不算断线，仍按这次邀请恢复交办；推送的地址立即保存", async () => {
  stopClients();
  const direct = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  dialing = { direct: Promise.reject(new Error("打洞失败")) };
  void dialing.direct!.catch(() => {});
  const target: PeerTarget = { type: "PeerTarget", peerId: B, deviceId: "B", name: "B", state: "disabled", outboundEnabled: false };
  local = machine("A", "claude", {
    RegisterPeerTarget: () => target,
    SetPeerEnabled: ({ enabled }) => ({ ...target, outboundEnabled: enabled }),
  });
  remote = machine("B", "codex", {
    BindDelegationPeer: async ({ daemonPublicKey }) => {
      await reply.promise;
      return { type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" };
    },
  });
  const bridge = pairingBridge();
  startClients(false);
  await pairHost("invite");
  await vi.waitFor(() => expect(requests(remote, "BindDelegationPeer")).toHaveLength(1));
  expect(state().hosts[B]?.route).toBe("relay");
  dialing.direct = direct.promise;
  const routes = { type: "HostRoutes" as const, addresses: ["10.0.0.1:1"] };
  remote.broadcast(routes);
  await vi.waitFor(() => expect(bridge.saveRoutes).toHaveBeenCalledWith(B, routes, false));
  const lists = requests(remote, "ListSessions").length;
  direct.resolve();
  await vi.waitFor(() => expect(state().hosts[B]?.route).toBe("direct"));
  // 列表按连接订阅，换了途径要重新读取。
  await vi.waitFor(() => expect(requests(remote, "ListSessions").length).toBeGreaterThan(lists));
  reply.resolve();
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "invite", false));
  expect(requests(local, "SetPeerEnabled")).toMatchObject([{ enabled: true }]);
});

const relay = { url: "wss://relay.example.com", routeId: "rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq" };
const registered: PeerTarget = {
  type: "PeerTarget", peerId: B, deviceId: "B", name: "B", state: "online", outboundEnabled: true, outboundRegistered: true,
};
const registrar = (peerRelay: boolean) => machine("A", "claude", {
  ListPeers: () => ({ type: "PeerList", peers: [registered] }),
  RegisterPeerTarget: () => registered,
}, { peerRelay });

it.each([
  ["新 daemon，直连和 relay 都有", true, ["10.0.0.1:1"], relay],
  ["新 daemon，只有 relay", true, [], relay],
  ["新 daemon，对方关了 relay", true, ["10.0.0.1:1"], undefined],
  ["旧 daemon，直连和 relay 都有", false, ["10.0.0.1:1"], relay],
] as const)("登记时按本机 daemon 的能力带上 relay（%s）", async (_, peerRelay, addresses, hostRelay) => {
  stopClients();
  local = registrar(peerRelay);
  const bridge = pairingBridge({
    id: B, name: "B", deviceId: "B", addresses: [...addresses], relay: hostRelay, restoreOutbound: false, updateId: "move", pairedClientId: "a",
  });
  startClients(false);
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "move", peerRelay));
  expect(bridge.takePendingPeer).toHaveBeenCalledWith(B, peerRelay);
  expect(requests(local, "RegisterPeerTarget")).toEqual([{
    type: "RegisterPeerTarget", peerId: B, deviceId: "B", name: "B", addresses, pairedClientId: "a", ...(peerRelay && hostRelay && { relay: hostRelay }),
  }]);
  expect(state().hosts[B]?.peerNeedsUpgrade).toBe(false);
});

it("旧 daemon 上只有 relay 的电脑不关联、不登记，只提示一次；升级后自动补上", async () => {
  stopClients();
  const notify = vi.spyOn(toastManager, "add");
  onTestFinished(() => notify.mockRestore());
  const old = local = registrar(false);
  remote = machine("B", "codex", {
    BindDelegationPeer: ({ daemonPublicKey }) => ({ type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" }),
  });
  const bridge = pairingBridge({ id: B, name: "B", deviceId: "B", addresses: [], relay, restoreOutbound: false, updateId: "invite" });
  startClients(false);
  await vi.waitFor(() => expect(state().hosts[B]?.peerNeedsUpgrade).toBe(true));
  const taken = bridge.takePendingPeer.mock.calls.length;
  old.dropConnections();
  await vi.waitFor(() => expect(bridge.takePendingPeer.mock.calls.length).toBeGreaterThan(taken), 3000);
  await vi.waitFor(() => expect(state().hosts.local.connection.status).toBe("open"));
  expect(notify.mock.calls.filter(([toast]) => toast.title === "暂时不能向 B 委派任务")).toHaveLength(1);
  expect(requests(remote, "BindDelegationPeer")).toHaveLength(0);
  expect(requests(old, "RegisterPeerTarget")).toHaveLength(0);
  expect(bridge.finishPeer).not.toHaveBeenCalled();

  local = registrar(true);
  old.dropConnections();
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "invite", true), 3000);
  expect(requests(local, "RegisterPeerTarget")).toMatchObject([{ addresses: [], relay, pairedClientId: "a" }]);
  expect(state().hosts[B]?.peerNeedsUpgrade).toBe(false);
});

it("对方推送的 relay 有变化时重新登记，没有变化时不登记", async () => {
  stopClients();
  local = registrar(true);
  let pending: PendingPeer | undefined;
  const bridge = pairingBridge({ id: B, name: "B", deviceId: "B", addresses: [], restoreOutbound: false, updateId: "first", relay, pairedClientId: "a" });
  startClients(false);
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "first", true));
  bridge.takePendingPeer.mockImplementation(async () => pending);
  bridge.finishPeer.mockImplementation(async () => { pending = undefined; });
  bridge.saveRoutes.mockResolvedValueOnce(false);
  const taken = bridge.takePendingPeer.mock.calls.length;
  remote.broadcast({ type: "HostRoutes", addresses: [], relay });
  await vi.waitFor(() => expect(bridge.saveRoutes).toHaveBeenCalledTimes(1));
  const moved = { ...relay, url: "wss://other.example.com" };
  bridge.saveRoutes.mockImplementationOnce(async () => {
    pending = { id: B, name: "B", deviceId: "B", addresses: [], restoreOutbound: false, updateId: "second", relay: moved, pairedClientId: "a" };
    return true;
  });
  remote.broadcast({ type: "HostRoutes", addresses: [], relay: moved });
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "second", true));
  expect(bridge.takePendingPeer).toHaveBeenCalledTimes(taken + 1);
  expect(requests(local, "RegisterPeerTarget")).toMatchObject([{ relay }, { relay: moved }]);
});

it("对方明确拒绝关联后结束待办，重连不再请求", async () => {
  stopClients();
  remote = machine("B", "codex", {
    BindDelegationPeer: () => { throw commandError("PeerIdentityMismatch", "Public key already in use"); },
  });
  const bridge = pairingBridge();
  startClients(false);
  await pairHost("invite");
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "invite", false));
  const previous = bridge.takePendingPeer.mock.calls.length;
  remote.dropConnections();
  await vi.waitFor(() => expect(bridge.takePendingPeer.mock.calls.length).toBeGreaterThan(previous), 3000);
  expect(requests(remote, "BindDelegationPeer")).toHaveLength(1);
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(0);
});

it.each([
  ["出站已关闭", { outboundRegistered: true }, true],
  ["已忘记", null, false],
  ["纯入站", { outboundRegistered: false, access: "full" }, false],
  ["纯入站已关闭", { outboundRegistered: false }, false],
  ["旧端无法确认登记", {}, false],
  ["旧端出站已开启", { outboundEnabled: true, state: "online" }, true],
] as const)("刷新地址只更新已有出站登记，不改变开关或补绑（%s）", async (_, fields, refresh) => {
  stopClients();
  const target: PeerTarget = { type: "PeerTarget", peerId: B, deviceId: "B", name: "B", state: "disabled", outboundEnabled: false, ...fields };
  local = machine("A", "claude", {
    ListPeers: () => ({ type: "PeerList", peers: fields ? [target] : [] }),
    RegisterPeerTarget: () => target,
  });
  const bridge = pairingBridge({
    id: B, name: "B", deviceId: "B", addresses: ["127.0.0.1:2"], restoreOutbound: false, updateId: "move", pairedClientId: "a",
  });
  startClients(false);
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "move", false));
  expect(requests(remote, "BindDelegationPeer")).toHaveLength(0);
  expect(requests(local, "SetPeerEnabled")).toHaveLength(0);
  expect(requests(local, "RegisterPeerTarget")).toMatchObject(refresh ? [{
    peerId: B, addresses: ["127.0.0.1:2"], pairedClientId: "a",
  }] : []);
});

it.each([false, true])("登记在途时移除电脑停止出站，立即重新配对仍能交办（有反向授权 %s）", async inbound => {
  stopClients();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let peer: PeerTarget | undefined;
  local = machine("A", "claude", {
    ListPeers: () => ({ type: "PeerList", peers: peer ? [peer] : [] }),
    RegisterPeerTarget: async ({ peerId, deviceId, name }) => {
      await pending;
      return peer = { type: "PeerTarget", peerId, deviceId, name, state: "connecting", outboundRegistered: true, outboundEnabled: peer?.outboundEnabled ?? true };
    },
    GetPeerGrant: () => {
      if (!inbound) throw commandError("NotFound", "Unknown source");
      return { type: "PeerGrant", peerId: B, enabled: true, access: "collaborate", projectOverrides: [], policyRevision: 1 };
    },
    ForgetPeer: () => {
      peer = undefined;
      return { type: "Ok" };
    },
    SetPeerEnabled: ({ enabled }) => (peer = { ...peer!, outboundEnabled: enabled }),
  });
  remote = machine("B", "codex", {
    BindDelegationPeer: ({ daemonPublicKey }) => ({ type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" }),
  });
  const bridge = pairingBridge();
  startClients(false);
  await pairHost("first");
  await vi.waitFor(() => expect(requests(local, "RegisterPeerTarget")).toHaveLength(1));
  const removing = removeHost(B);
  release();
  await removing;
  expect(peer?.outboundEnabled).toBe(inbound ? false : undefined);
  expect(requests(local, "ForgetPeer")).toHaveLength(inbound ? 0 : 1);
  expect(state().hosts[B]).toBeUndefined();
  await pairHost("again");
  await vi.waitFor(() => expect(bridge.finishPeer).toHaveBeenCalledWith(B, "again", false));
  expect(peer?.outboundEnabled).toBe(true);
  expect(requests(local, "SetPeerEnabled")).toMatchObject(inbound ? [{ enabled: false }, { enabled: true }] : []);
});

it("移除电脑后重新接受邀请恢复交办，普通重连不改变手动关闭的状态", async () => {
  stopClients();
  // 登记时沿用原来的开关，和 daemon 一致。
  let peer: PeerTarget | undefined;
  local = machine("A", "claude", {
    GetPeerGrant: () => ({ type: "PeerGrant", peerId: B, enabled: true, access: "full", projectOverrides: [], policyRevision: 0 }),
    ListPeers: () => ({ type: "PeerList", peers: peer ? [peer] : [] }),
    RegisterPeerTarget: ({ peerId, deviceId, name }) =>
      (peer = { type: "PeerTarget", peerId, deviceId, name, state: "disabled", outboundRegistered: true, outboundEnabled: peer?.outboundEnabled ?? true }),
    SetPeerEnabled: ({ enabled }) => (peer = { ...peer!, outboundEnabled: enabled }),
  });
  remote = machine("B", "codex", {
    BindDelegationPeer: ({ daemonPublicKey }) => ({ type: "PeerBinding", peerId: daemonPublicKey, pairedClientId: "a" }),
  });
  pairingBridge();
  const outbound = () => state().hosts.local.peers.find((item) => item.peerId === B)?.outboundEnabled;
  startClients(false);
  await pairHost("invite");
  await vi.waitFor(() => expect(outbound()).toBe(true));
  expect(requests(local, "SetPeerEnabled")).toHaveLength(0);

  // 手动关闭后两端都重连一次。
  await setPeerEnabled(B, false);
  const loads = requests(local, "ListPeers").length;
  const reads = requests(remote, "ListProjects").length;
  local.dropConnections();
  remote.dropConnections();
  await vi.waitFor(() => {
    expect(requests(local, "ListPeers").length).toBeGreaterThan(loads);
    expect(requests(remote, "ListProjects").length).toBeGreaterThan(reads);
    expect(state().hosts.local.connection.status).toBe("open");
    expect(state().hosts[B]?.connection.status).toBe("open");
  }, 3000);
  expect(outbound()).toBe(false);
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(1);
  expect(requests(local, "SetPeerEnabled")).toHaveLength(1);

  await removeHost(B);
  await pairHost("invite again");
  await vi.waitFor(() => expect(outbound()).toBe(true));
  expect(requests(local, "RegisterPeerTarget")).toHaveLength(2);
});

it.each(["$draft", "$agent"])("%s 的附件跟随原电脑，上传时换机、重启后只发给原电脑", async (key) => {
  newDraft({ hostId: B, projectId: "p" });
  attachFiles(key, [new File(["remote data"], "demo.txt")]);
  const id = state().hosts[B]!.inputs[key]!.attachments![0]!.id;
  newDraft({ hostId: LOCAL_HOST });
  setInput(key, { text: "", mentions: [] }, B);
  await vi.waitFor(() => expect(uploads.getState()[id]).toBeUndefined());
  expect(state().hosts.local.inputs[key]).toBeUndefined();
  expect(requests(local, "UploadAttachment")).toHaveLength(0);
  expect(requests(remote, "UploadAttachment")).toHaveLength(1);
  const attachment = state().hosts[B]!.inputs[key]!.attachments![0]!;
  await expect(attachmentBlob(LOCAL_HOST, attachment)).rejects.toMatchObject({ error: { code: "AttachmentNotFound" } });
  startClients(true);
  await ready();
  newDraft({ hostId: B, projectId: "p" });
  expect(await (await attachmentBlob(B, attachment)).text()).toBe("remote data");
  setDraft({ remote: { peerId: A } });
  expect(canAttach(state(), key)).toBe(true);
  setDraft({ remote: undefined });
  await sendInput(key);
  expect(requests(remote, "SendTurn")).toEqual([{ type: "SendTurn", sessionId: state().selectedId, text: "", attachments: [id] }]);
  expect(state().hosts[B]!.inputs[key]).toBeUndefined();
  expect(requests(local, "SendTurn")).toHaveLength(0);
});

it("移除电脑时清理它在内存里的传输，保留它已经完成的草稿", async () => {
  newDraft({ hostId: B, projectId: "p" });
  attachFiles("$draft", [new File(["stored"], "done")]);
  await vi.waitFor(() => expect(Object.keys(uploads.getState())).toHaveLength(0));
  const done = state().hosts[B]!.inputs.$draft;
  setMockOnline(B, false);
  attachFiles("$draft", [new File(["partial"], "uploading")]);
  await removeHost(B);
  expect(Object.keys(uploads.getState())).toHaveLength(0);
  expect(JSON.parse(saved.get("tenon:inputs:" + B)!)).toEqual({ $draft: done });
  expect(state().draft.hostId).toBe(LOCAL_HOST);
});

it("每台电脑的建议设置和标题独立修改，也可以一起改", async () => {
  const title = { mode: "off" } as const;
  const suggestion = { mode: "model", runtimeId: "r", model: "small" } as const;
  await setAssistSettings(B, { suggestion });
  expect(await setAssistSettings(B, { title })).toEqual({ type: "AssistSettings", title, suggestion });
  expect(await getAssistSettings(LOCAL_HOST)).toMatchObject({ title: { mode: "auto" }, suggestion: { mode: "auto" } });
  expect(await setAssistSettings(LOCAL_HOST, { title, suggestion })).toMatchObject({ title, suggestion });
  await expect(setAssistSettings(LOCAL_HOST, {})).rejects.toThrow(TypeError);
  expect(requests(local, "SetAssistSettings")).toHaveLength(1);
});

it("搭档每台电脑各一份，连上就读取，别处的修改推送过来，重名时列表不变", async () => {
  stopClients();
  local = machine("A", "claude", {}, { partners: true });
  remote = machine("B", "codex", {}, { partners: true });
  const partner = { id: "a", name: "Review", runtimeId: "r", config: { modelId: "m" } };
  remote.partners = [partner];
  startClients(true);
  await vi.waitFor(() => expect(state().hosts[B]?.partners).toEqual([partner]));
  expect(state().hosts.local.partners).toEqual([]);
  await expect(savePartner(B, { ...partner, id: "b", name: "review" })).rejects.toThrow("Another partner already uses this name");
  expect(state().hosts[B]?.partners).toEqual([partner]);
  const phone = await other(remote);
  const renamed = { ...partner, name: "审查" };
  await phone.request({ type: "SavePartner", partner: renamed });
  await vi.waitFor(() => expect(state().hosts[B]?.partners).toEqual([renamed]));
  await removePartner(B, "a");
  expect(state().hosts[B]?.partners).toEqual([]);
  phone.stop();
});

const other = (daemon: MockDaemon) => new Promise<ProtocolClient>((resolve) => {
  const client: ProtocolClient = new ProtocolClient({ open: daemon.open, onStatus: (status) => { if (status === "open") resolve(client); } });
  client.start();
});

it("电脑和项目的名称、图标保存在所属电脑，另一端修改后更新，离线和重开后保留上次的内容", async () => {
  await updateDisplay(B, undefined, { name: "书房", icon: { type: "emoji", emoji: "🏠" } });
  await updateDisplay(B, "p", { icon: { type: "builtin", name: "code", color: "blue" } });
  expect(state().hosts[B]).toMatchObject({ name: "书房", icon: { emoji: "🏠" }, projects: [{ name: "B", path: "/B", icon: { name: "code", color: "blue" } }] });
  expect(state().hosts.local).toMatchObject({ name: "A", projects: [{ name: "A" }] });
  expect(requests(local, "UpdateDevice")).toHaveLength(0);

  const client = await other(remote);
  await client.request({ type: "UpdateDevice", name: "客厅" });
  await client.request({ type: "UpdateProject", projectId: "p", name: "网站" });
  await vi.waitFor(() => expect(state().hosts[B]).toMatchObject({ name: "客厅", icon: { emoji: "🏠" }, projects: [{ name: "网站", icon: { name: "code" } }] }));

  expect(displayLocked(state().hosts[B]!)).toBeUndefined();
  setMockOnline(B, false);
  await vi.waitFor(() => expect(displayLocked(state().hosts[B]!)).toBe("display.offline"));
  await expect(updateDisplay(B, undefined, { name: "x" })).rejects.toThrow("后台服务未连接");
  expect(state().hosts[B]).toMatchObject({ name: "客厅", projects: [{ name: "网站" }] });
  client.stop();
  // 重开时那台仍离线，也显示上次的名称和图标，不用配对时的名称。
  startClients(true);
  expect(state().hosts[B]).toMatchObject({ name: "客厅", icon: { emoji: "🏠" } });
  setMockOnline(B, true);
  await ready();
  await updateDisplay(B, undefined, { name: null, icon: null });
  expect(state().hosts[B]).toMatchObject({ name: "B", icon: undefined });
});

it("交办登记里的旧名称换成那台电脑现在的名称", async () => {
  stopClients();
  local = machine("A", "claude", {
    ListPeers: () => ({ type: "PeerList", peers: [{ type: "PeerTarget", peerId: B, deviceId: "B", name: "旧名称", state: "online", outboundEnabled: true }] }),
  });
  startClients(true);
  await vi.waitFor(() => expect(state().hosts.local.peers[0]?.name).toBe("B"));
  await updateDisplay(B, undefined, { name: "书房" });
  expect(state().hosts.local.peers[0]?.name).toBe("书房");
});

it("断线保留最后一轮，重新追上事件流后才恢复运行标记", async () => {
  remote.startTurn(second, "run", undefined, false);
  await vi.waitFor(() => expect(selectRowStatus(state(), second)).toBe("running"));
  const turn = state().sessions[second]!.activeTurnId;
  setMockOnline(B, false);
  await vi.waitFor(() => expect(state().hosts[B]!.connection.status).not.toBe("open"));
  expect(state().sessions[second]!.activeTurnId).toBe(turn);
  expect(selectRowStatus(state(), second)).toBe("stale");
  setMockOnline(B, true);
  await vi.waitFor(() => expect(selectRowStatus(state(), second)).toBe("running"));
});

it("重启恢复最后编辑的电脑和目标，切回本机仍用本机草稿配置", async () => {
  remote.projects.push({ ...remote.projects[0]!, id: "other", name: "其他项目" });
  remote.runtimes.push({ ...remote.runtimes[0]!, id: "other" });
  setDraft({ config: { planMode: true } });
  setInput("$draft", { text: "本机", mentions: [] });
  newDraft({ hostId: B });
  setInput("$draft", { text: "远端", mentions: [] });
  flushInputs();
  const config = { permissionMode: "auto" as const, modelId: "m" };
  setDraft({ projectId: "other", runtimeId: "other", config });
  startClients(true);
  await ready();
  expect(state().draft).toMatchObject({ hostId: B, projectId: "other", runtimeId: "other", config });
  newDraft({ hostId: LOCAL_HOST });
  expect(state().draft).toMatchObject({ projectId: "p", runtimeId: "r", config: { planMode: true } });
  newDraft({ hostId: B });
  await sendInput("$draft");
  expect(requests(remote, "CreateSession")).toEqual([{ type: "CreateSession", projectId: "other", runtimeId: "other", config }]);
  expect(requests(local, "CreateSession")).toHaveLength(0);
});

it("工作树选项只跟当前项目和未发送的草稿，空白名称发送为游离，成功后清空", async () => {
  local = machine("A", "claude", {}, { sessionWorktree: true });
  first = local.createSession("p", "r").id;
  local.startRun(first);
  startClients(true);
  await ready();
  setDraft({ worktree: { baseBranch: "main", branchName: "feat/login" } });
  setInput("$draft", { text: "登录", mentions: [] });
  expect(state().hosts.local.inputs.$draft?.target?.worktree).toEqual(state().draft.worktree);
  await sendInput("$draft");
  expect(requests(local, "CreateSession").at(-1)).toMatchObject({ worktree: { baseBranch: "main", branchName: "feat/login" } });
  expect(state().sessions[state().selectedId!]?.session?.workspace?.branch).toBe("feat/login");
  newDraft();
  expect(state().draft.worktree).toBeUndefined();
  setDraft({ worktree: { branchName: "   " } });
  setInput("$draft", { text: "另一个", mentions: [] });
  await sendInput("$draft");
  expect(requests(local, "CreateSession").at(-1)).toMatchObject({ worktree: {} });
  expect(requests(local, "CreateSession").at(-1)).not.toHaveProperty("worktree.branchName");
  newDraft();
  setDraft({ worktree: {} });
  newDraft();
  expect(state().draft.worktree).toBeUndefined();
  setDraft({ worktree: {} });
  setDraft({ projectId: null });
  expect(state().draft.worktree).toBeUndefined();
});

it("旧后台不会把工作树草稿发往原目录", async () => {
  startClients(true);
  await ready();
  setDraft({ worktree: { branchName: "keep" } });
  setInput("$draft", { text: "先隔离", mentions: [] });
  await sendInput("$draft");
  expect(requests(local, "CreateSession")).toHaveLength(0);
  expect(state().draft.worktree).toEqual({ branchName: "keep" });
  expect(state().hosts.local.inputs.$draft?.text).toBe("先隔离");
});

it("新对话首页开的自动批准随草稿保存，只用一次，基础中继时不带", async () => {
  setDraft({ unattended: true });
  setInput("$draft", { text: "第一句", mentions: [] });
  flushInputs();
  startClients(true);
  await ready();
  expect(state().draft.unattended).toBe(true);
  await sendInput("$draft");
  expect(requests(local, "CreateSession")).toEqual([{ type: "CreateSession", projectId: "p", runtimeId: "r", unattended: true }]);
  expect(state().sessions[state().selectedId!]?.session?.unattended).toBe(true);

  newDraft();
  expect(state().draft.unattended).toBeUndefined();
  setDraft({ unattended: true });
  updateHost(LOCAL_HOST, { relayTier: "ordinary" });
  setInput("$draft", { text: "第二句", mentions: [] });
  await sendInput("$draft");
  expect(requests(local, "CreateSession").at(-1)).toEqual({ type: "CreateSession", projectId: "p", runtimeId: "r" });

  updateHost(LOCAL_HOST, { relayTier: undefined });
  setDraft({ unattended: true });
  setInput("$draft", { text: "第三句", mentions: [] });
  const sending = sendInput("$draft");
  newDraft();
  await sending;
  expect(requests(local, "CreateSession").at(-1)).toMatchObject({ unattended: true });
  expect(state().draft.unattended).toBeUndefined();
});

it("草稿项目和 Agent 都已移除时保留内容，提示回到默认并清除原权限", async () => {
  const notify = vi.spyOn(toastManager, "add");
  onTestFinished(() => notify.mockRestore());
  setDraft({ projectId: "gone", runtimeId: "gone", config: { permissionMode: "full-access" }, unattended: true });
  setInput("$draft", { text: "别丢", mentions: [] });
  startClients(true);
  await ready();
  expect(state().hosts.local.inputs.$draft?.text).toBe("别丢");
  expect(state().draft).toMatchObject({ projectId: "p", runtimeId: "r" });
  expect(state().draft.config).toBeUndefined();
  expect(state().draft.unattended).toBeUndefined();
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "草稿原来的项目已不存在，请核对发送位置" }));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "草稿原来的 Agent 已不存在，请核对 Agent 和权限" }));
});

it("选了其他电脑 Agent 的草稿等远端目录返回再核对 Agent，不会误用本机同名 Agent", async () => {
  const target = { peerId: B };
  const runtime = local.runtimes[0]!;
  const gate = Promise.withResolvers<void>();
  local = machine("A", "claude", { ListRemoteRuntimes: async () => {
    await gate.promise;
    return { type: "RemoteRuntimes", runtimes: [{ peerId: B, name: "MacBook", runtime, access: "full", remoteExecution: true, remoteExecutionEnabled: true }] };
  } }, { remoteRun: true });
  first = local.createSession("p", "r").id;
  local.startRun(first);
  setDraft({ runtimeId: "r", remote: target });
  setInput("$draft", { text: "看一下登录页", mentions: [] });
  startClients(true);
  await ready();
  expect(state().draft.remote).toEqual(target);
  gate.resolve();
  await vi.waitFor(() => expect(state().hosts.local.remoteRuntimes).toHaveLength(1));
  expect(state().draft.remote).toEqual(target);
});

it("选好的 Agent 所在电脑离线后保留选择，不换成别的 Agent", async () => {
  let online = true;
  local = machine("A", "claude", { ListRemoteRuntimes: () => ({ type: "RemoteRuntimes", runtimes: online
    ? [{ peerId: B, name: "MacBook", runtime: { ...local.runtimes[0]!, id: "far" }, access: "full", remoteExecution: true, remoteExecutionEnabled: true }] : [] }) }, { remoteRun: true });
  first = local.createSession("p", "r").id;
  local.startRun(first);
  startClients(true);
  await ready();
  await vi.waitFor(() => expect(state().hosts.local.remoteRuntimes).toHaveLength(1));
  newDraft({ hostId: LOCAL_HOST });
  setDraft({ runtimeId: "far", remote: { peerId: B } });
  online = false;
  await loadRemoteRuntimes(LOCAL_HOST);
  expect(state().hosts.local.remoteRuntimes).toEqual([]);
  expect(state().draft).toMatchObject({ runtimeId: "far", remote: { peerId: B } });
});

it("默认 Agent 跳过未安装和未登录，切换电脑时同样选择可用 Agent", async () => {
  for (const host of [local, remote]) {
    const base = host.runtimes[0]!;
    host.runtimes.unshift({ ...base, id: "missing", discoveryStatus: "not-installed" }, { ...base, id: "login", discoveryStatus: "not-logged-in" });
  }
  startClients(true);
  await ready();
  expect(state().draft.runtimeId).toBe("r");
  newDraft({ hostId: B });
  expect(state().draft.runtimeId).toBe("r");
});

it("没有可用 Agent 时保留首项，探测完成后更新默认值，手选的 Agent 保持不变", async () => {
  const base = local.runtimes[0]!;
  local.runtimes[0] = { ...base, discoveryStatus: "not-installed" };
  local.runtimes.push({ ...base, id: "next", discoveryStatus: "discovering" });
  startClients(true);
  await ready();
  expect(state().draft.runtimeId).toBe("r");
  local.setRuntime({ ...base, id: "next", discoveryStatus: "ready" });
  await vi.waitFor(() => expect(state().draft.runtimeId).toBe("next"));
  setDraft({ runtimeId: "r" });
  local.setRuntime({ ...base, id: "third", discoveryStatus: "ready" });
  await vi.waitFor(() => expect(state().hosts.local.runtimes).toHaveLength(3));
  expect(state().draft.runtimeId).toBe("r");
});

it("按电脑记住上次成功创建任务的 Agent，失去登录后用第一个可用 Agent", async () => {
  const preferred = { ...local.runtimes[0]!, id: "other" };
  local.setRuntime(preferred);
  remote.setRuntime(preferred);
  await vi.waitFor(() => expect(state().hosts.local.runtimes).toHaveLength(2));
  setDraft({ runtimeId: preferred.id });
  setInput("$draft", { text: "用另一个", mentions: [] });
  await sendInput("$draft");
  startClients(true);
  await ready();
  expect(state().draft.runtimeId).toBe("other");
  newDraft({ hostId: B });
  expect(state().draft.runtimeId).toBe("r");
  local.setRuntime({ ...preferred, discoveryStatus: "not-logged-in" });
  await vi.waitFor(() => expect(state().hosts.local.runtimes[1]?.discoveryStatus).toBe("not-logged-in"));
  newDraft({ hostId: LOCAL_HOST });
  expect(state().draft.runtimeId).toBe("r");
});

it("发出消息才记住整套选择，按 Agent 所在的电脑分开；已有对话里改了也算", async () => {
  const options = [{ id: "low", label: "low" }, { id: "high", label: "high" }] as [{ id: string; label: string }, { id: string; label: string }];
  const models = ["one", "two"].map((modelId) => ({ id: modelId, label: modelId, optionDescriptors: [{ type: "select" as const, id: "effort", label: "Effort", options, defaultValue: "low" }] }));
  const capabilities = { ...local.runtimes[0]!.capabilities, permissionModes: ["auto" as const, "full-access" as const], planMode: true };
  local.setRuntime({ ...local.runtimes[0]!, models, capabilities, defaultModelId: "one" });
  remote.setRuntime({ ...remote.runtimes[0]!, id: "s", models, capabilities, defaultModelId: "one" });
  await vi.waitFor(() => expect(state().hosts[B]!.runtimes).toHaveLength(2));
  newDraft({ hostId: LOCAL_HOST });
  setDraft({ runtimeId: "r" });
  expect(draftConfig(state())).toEqual({ modelId: "one", options: { effort: "low" } });
  changeConfig({ modelId: "two", options: { effort: "high" }, permissionMode: "full-access", planMode: true });
  // 选了还没发，换个 Agent 再回来就不算。
  setDraft({ config: undefined });
  expect(draftConfig(state())).toEqual({ modelId: "one", options: { effort: "low" } });

  const picked = { modelId: "two", options: { effort: "high" }, permissionMode: "full-access" as const, planMode: true };
  changeConfig(picked);
  setInput("$draft", { text: "记住这套", mentions: [] });
  await sendInput("$draft");
  const id = state().selectedId!;
  expect(state().sessions[id]!.session!.config).toEqual(picked);
  newDraft();
  expect(state().draft).toMatchObject({ runtimeId: "r", autoRuntime: true });
  expect(draftConfig(state())).toEqual(picked);
  newDraft({ hostId: B });
  setDraft({ runtimeId: "s" });
  expect(draftConfig(state())).toEqual({ modelId: "one", options: { effort: "low" } });

  await vi.waitFor(() => expect(state().sessions[id]!.activeTurnId).toBeDefined());
  local.endTurn(id, state().sessions[id]!.activeTurnId!, "completed");
  await vi.waitFor(() => expect(state().sessions[id]!.activeTurnId).toBeUndefined());
  selectSession(id);
  changeConfig({ modelId: "one", options: { effort: "high" } });
  expect(useLastChoices.getState().configs.r).toEqual(picked);
  setInput(id, { text: "换个模型", mentions: [] });
  await sendInput(id);
  await vi.waitFor(() => expect(useLastChoices.getState().configs.r).toEqual({ ...picked, modelId: "one" }));

  // 模型下架后用默认的，其余照旧。
  local.setRuntime({ ...local.runtimes[0]!, models: [models[1]!], defaultModelId: "two" });
  await vi.waitFor(() => expect(state().hosts.local.runtimes[0]!.models).toHaveLength(1));
  newDraft({ hostId: LOCAL_HOST });
  expect(draftConfig(state())).toEqual(picked);
});

it("在委派出来的对话里改模型再发，不算上次用的", async () => {
  const id = local.createSession("p", "r", { delegatedFrom: { sessionId: first, delegationId: "work" } }).id;
  local.startRun(id);
  await vi.waitFor(() => expect(state().sessions[id]).toBeDefined());
  selectSession(id);
  changeConfig({ modelId: "one" });
  setInput(id, { text: "换个模型", mentions: [] });
  await sendInput(id);
  await vi.waitFor(() => expect(local.received.some((message) => message.type === "Request" && message.command.type === "SendTurn")).toBe(true));
  await vi.waitFor(() => expect(state().hosts.local.inputs[id]?.text ?? "").toBe(""));
  expect(useLastChoices.getState().configs).toEqual({});
});

it("上次用的是其他电脑上的 Agent，新任务仍用它；它不在时用本机的", async () => {
  let online = true;
  const { capabilities } = local.runtimes[0]!;
  local = machine("A", "claude", { ListRemoteRuntimes: () => ({ type: "RemoteRuntimes", runtimes: online
    ? [{ peerId: B, name: "MacBook", runtime: { ...local.runtimes[0]!, id: "far", capabilities }, access: "full", remoteExecution: true, remoteExecutionEnabled: true }] : [] }) }, { remoteRun: true });
  first = local.createSession("p", "r").id;
  local.startRun(first);
  rememberChoice(LOCAL_HOST, { runtimeId: "far", remote: { peerId: B } }, {});
  startClients(true);
  await ready();
  await vi.waitFor(() => expect(state().draft).toMatchObject({ runtimeId: "far", remote: { peerId: B } }));
  online = false;
  await loadRemoteRuntimes(LOCAL_HOST);
  expect(state().draft.runtimeId).toBe("r");
  expect(state().draft.remote).toBeUndefined();
});

it("新建和发送时其他电脑上的 Agent 没登录，提示去那台电脑登录；本机的提示不变", async () => {
  const notLoggedIn = () => { throw commandError("RuntimeNotLoggedIn", "Runtime authentication required"); };
  local = machine("A", "claude", {
    ListRemoteRuntimes: () => ({ type: "RemoteRuntimes", runtimes: [
      { peerId: B, name: "MacBook", runtime: { ...local.runtimes[0]!, id: "far", harness: "codex", deviceId: "9f1c2f7e-0000-4000-8000-000000000000" }, access: "full", remoteExecution: true, remoteExecutionEnabled: true },
    ] }),
    CreateSession: notLoggedIn, SendTurn: notLoggedIn,
  }, { remoteRun: true });
  first = local.createSession("p", "r").id;
  local.startRun(first);
  const far = local.createSession("p", "far", { remote: { peerId: B } }).id;
  startClients(true);
  await ready();
  await vi.waitFor(() => expect(state().hosts.local.remoteRuntimes).toHaveLength(1));
  const notify = vi.spyOn(toastManager, "add");
  onTestFinished(() => { notify.mockRestore(); });
  const failure = async (key: string) => {
    notify.mockClear();
    setInput(key, { text: "看一下登录页", mentions: [] });
    await sendInput(key);
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    return notify.mock.calls[0]![0].description;
  };
  newDraft({ hostId: LOCAL_HOST, projectId: "p" });
  setDraft({ runtimeId: "far", remote: { peerId: B } });
  expect(await failure("$draft")).toContain("请到 MacBook 上登录 Codex");
  expect(await failure(far)).toContain("请到 MacBook 上登录 Codex");
  expect(await failure(first)).toBe("Runtime authentication required");
});
