import {
  PROTOCOL_VERSIONS, type Command, type Credit, type ListRuntimesResult, type Request, type Runtime, type RuntimeUpdated, type SessionEvent,
  type Partner, type PeerTarget, type SetSuperAgentSettings, type TopicMessage, type Snapshot, type Subscribe,
} from "@tenonade/protocol";
import { describe, expect, it, vi } from "vitest";
import { DESKTOP_FEATURES, ProtocolClient, type ConnectionStatus } from "./client";
import { MockDaemon } from "./mock/mock-daemon";
import { RequestError } from "./client";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function setup(options: { creditWindow?: number } = {}) {
  const daemon = new MockDaemon();
  const statuses: ConnectionStatus[] = [];
  const client = new ProtocolClient({
    open: daemon.open,
    onStatus: (status) => statuses.push(status),
    creditWindow: options.creditWindow ?? 8,
    reconnectDelaysMs: [0],
  });
  const session = daemon.createSession("p", "rt");
  const events: SessionEvent[] = [];
  const snapshots: Snapshot[] = [];
  const handlers = { onEvent: (e: SessionEvent) => events.push(e), onSnapshot: (s: Snapshot) => snapshots.push(s) };
  const say = (text: string) =>
    daemon.append(session.id, { type: "ItemAdded", item: { type: "notice", id: daemon.id("n"), status: "completed", text } });
  const commands = <T extends Request["command"]["type"]>(type: T) =>
    daemon.received
      .filter((m): m is Request => m.type === "Request" && m.command.type === type)
      .map((m) => m.command as Extract<Request["command"], { type: T }>);
  const credits = () => daemon.received.filter((m): m is Credit => m.type === "Credit").map((m) => m.credit);
  return { daemon, client, session, events, snapshots, handlers, say, commands, credits, statuses };
}

describe("ProtocolClient", () => {
  it("工作树建好后唯一连接断开，重连用同一请求取回原会话", async () => {
    const daemon: MockDaemon = new MockDaemon({ features: { sessionWorktree: true }, commands: {
      CreateSession: () => {
        const session = daemon.createSession("p", "rt");
        if (daemon.sessions.size === 1) daemon.dropConnections();
        return session;
      },
    } });
    const client = new ProtocolClient({ open: daemon.open, reconnectDelaysMs: [0] });
    client.start();
    await settle();
    try {
      const session = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "rt", worktree: {} });
      const sent = daemon.received.filter((m): m is Request => m.type === "Request" && m.command.type === "CreateSession");
      expect(sent).toHaveLength(2);
      expect(sent[1]?.requestId).toBe(sent[0]?.requestId);
      expect([...daemon.sessions.keys()]).toEqual([session.id]);
    } finally { client.stop(); }
  });

  it("握手后才发请求，并按 requestId 关联响应", async () => {
    const { client, daemon, statuses } = setup();
    client.start();
    await settle();
    expect(daemon.received[0]).toMatchObject({ type: "Hello", versions: PROTOCOL_VERSIONS });
    expect(statuses.at(-1)).toBe("open");
    const [sessions, runtimes] = await Promise.all([
      client.request({ type: "ListSessions" }),
      client.request({ type: "ListRuntimes" }),
    ]);
    expect(sessions.type).toBe("ListSessionsResult");
    expect(sessions.sessions).toHaveLength(1);
    expect(runtimes.type).toBe("ListRuntimesResult");
    client.stop();
  });

  it("命令失败时以 RequestError 拒绝", async () => {
    const { client } = setup();
    client.start();
    await settle();
    await expect(client.request({ type: "GetSnapshot", sessionId: "nope" })).rejects.toMatchObject({
      error: { type: "CommandError", code: "mock" },
    });
    client.stop();
  });

  it("中止请求时立即拒绝，并让 daemon 取消；已有结果后再中止不发取消", async () => {
    const daemon = new MockDaemon({ features: { fileSearch: true }, commands: { SearchFiles: () => new Promise(() => {}) } });
    const client = new ProtocolClient({ open: daemon.open });
    client.start();
    await settle();
    const abort = new AbortController();
    const search = client.request({ type: "SearchFiles", projectId: "p", query: "a", limit: 5 }, "search-1", abort.signal);
    abort.abort();
    await expect(search).rejects.toMatchObject({ name: "AbortError" });
    const done = new AbortController();
    await client.request({ type: "ListSessions" }, undefined, done.signal);
    done.abort();
    expect(daemon.received.filter((m) => m.type === "Cancel")).toEqual([{ type: "Cancel", requestId: "search-1" }]);
    client.stop();
  });

  it("重启客户端后写请求不会复用旧的幂等回执", async () => {
    const daemon = new MockDaemon();
    for (let n = 0; n < 2; n++) {
      const client = new ProtocolClient({ open: daemon.open });
      client.start();
      await settle();
      await client.request({ type: "CreateSession", projectId: "p", runtimeId: "rt" });
      client.stop();
    }
    const requests = daemon.received.filter((message) => message.type === "Request");
    expect(new Set(requests.map((request) => request.requestId)).size).toBe(2);
  });

  it("补推处理完才通知已追上，重连和改用快照后各通知一次", async () => {
    const { client, daemon, session, events, snapshots, handlers, say } = setup({ creditWindow: 2 });
    const seen: number[] = [];
    const onLive = () => seen.push(events.at(-1)?.seq ?? 0);
    for (const text of ["a", "b", "c"]) say(text);
    client.start();
    await settle();
    client.subscribe(session.id, { ...handlers, onLive });
    await settle();
    expect(seen).toEqual([4]);
    say("d");
    await settle();
    daemon.dropConnections();
    await settle();
    expect(seen).toEqual([4, 5]);
    daemon.dropConnections();
    say("e");
    daemon.compact(session.id, 6);
    await settle();
    expect(snapshots).toHaveLength(1);
    expect(seen).toHaveLength(3);
    client.stop();
  });

  it("断线后按 cursor 重新订阅，只补推之后的事件", async () => {
    const { client, daemon, session, events, handlers, say, commands, statuses } = setup();
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();
    say("a");
    say("b");
    await settle();
    const before = events.map((e) => e.seq);
    expect(before).toEqual([1, 2, 3]);

    daemon.dropConnections();
    // 断线期间产生的事件。
    say("c");
    say("d");
    await settle();

    expect(statuses).toContain("reconnecting");
    expect(statuses.at(-1)).toBe("open");
    expect(commands("Subscribe").map((c) => c.cursor)).toEqual([0, 3]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(client.cursorOf(session.id)).toBe(5);
    client.stop();
  });

  it("重复补推的事件按 seq 去重", async () => {
    const { client, daemon, session, events, handlers, say } = setup();
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    say("a");
    await settle();
    daemon.replayOverlap = 2;
    daemon.dropConnections();
    say("b");
    await settle();
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    client.stop();
  });

  it("用 Credit 控制背压：先给一个窗口，每消费半个窗口补发一次", async () => {
    const { client, session, events, handlers, say, credits } = setup({ creditWindow: 4 });
    for (let i = 0; i < 9; i++) say(String(i)); // 加上 SessionCreated 共 10 条
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();

    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(credits()).toEqual([4, 2, 2, 2, 2, 2]);
    // daemon 发出的条数从不超过已授予的额度。
    expect(events.length).toBeLessThanOrEqual(credits().reduce((a, b) => a + b, 0));
    client.stop();
  });

  it("额度用完且未补发时 daemon 暂停发送", async () => {
    const { client, daemon, session, handlers, say } = setup({ creditWindow: 4 });
    client.start();
    await settle();
    const seen: number[] = [];
    client.subscribe(session.id, { ...handlers, onEvent: (e) => seen.push(e.seq) });
    await settle();
    // 拦截客户端发出的 Credit，模拟渲染层还没处理完。
    const open = daemon.received.length;
    const realSend = (daemon as unknown as { receive: (...args: unknown[]) => void }).receive.bind(daemon);
    (daemon as unknown as { receive: (c: unknown, m: { type: string }) => void }).receive = (c, m) => {
      if (m.type !== "Credit") realSend(c, m);
    };
    for (let i = 0; i < 10; i++) say(String(i));
    await settle();
    // 初始窗口 4：SessionCreated 占 1，之后只再收到 3 条。
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(daemon.received.length).toBe(open);
    client.stop();
  });

  it("订阅或快照被拒绝时通知订阅方，断线时不通知，重新订阅后正常", async () => {
    const { client, daemon, session, handlers, events } = setup();
    const errors: string[] = [];
    const watch = { ...handlers, onError: (error: RequestError) => errors.push(error.message) };
    daemon.loadFailures.set(session.id, "读不到");
    client.subscribe(session.id, watch);
    client.start();
    await settle();
    expect(errors).toEqual(["读不到"]);
    daemon.loadFailures.clear();
    client.subscribe(session.id, watch);
    daemon.dropConnections();
    await settle();
    expect(errors).toHaveLength(1);
    expect(events).not.toHaveLength(0);
    client.stop();
  });

  it("收到 SnapshotRequired 时拉快照，并从快照的 cursor 重新订阅", async () => {
    const { client, daemon, session, events, snapshots, handlers, say, commands } = setup();
    for (let i = 0; i < 5; i++) say(String(i));
    daemon.compact(session.id, 4);
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();

    expect(commands("GetSnapshot")).toHaveLength(1);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.cursor).toBe(6);
    expect(events).toHaveLength(0);
    expect(commands("Subscribe").map((c: Subscribe) => c.cursor)).toEqual([0, 6]);
    expect(commands("Unsubscribe")).toHaveLength(1);

    say("after");
    await settle();
    expect(events.map((e) => e.seq)).toEqual([7]);
    client.stop();
  });

  it("daemon 拒绝版本时不按断线的间隔重连", async () => {
    const statuses: ConnectionStatus[] = [];
    let opened = 0;
    const client = new ProtocolClient({
      reconnectDelaysMs: [0],
      onStatus: (status) => statuses.push(status),
      open: async (handlers) => {
        opened++;
        return {
          send: () =>
            queueMicrotask(() =>
              handlers.onLine(JSON.stringify({ type: "Reject", versions: { min: 2, max: 3 }, reason: "too-old" })),
            ),
          close: () => {},
        };
      },
    });
    client.start();
    await settle();
    expect(statuses.at(-1)).toBe("rejected");
    expect(opened).toBe(1);
  });

  it("daemon 只支持更新的协议时，提示更新 App", async () => {
    const details: (string | undefined)[] = [];
    const versions = { min: PROTOCOL_VERSIONS.max + 1, max: PROTOCOL_VERSIONS.max + 1 };
    for (const reply of [{ type: "Reject", versions, reason: "too-old" }, { type: "Welcome", versions, version: versions.max }]) {
      const client = new ProtocolClient({
        onStatus: (status, detail) => { if (status === "rejected") details.push(detail); },
        open: async (handlers) => ({ send: () => queueMicrotask(() => handlers.onLine(JSON.stringify(reply))), close: () => {} }),
      });
      client.start();
      await settle();
    }
    expect(details).toEqual(Array(2).fill("后台服务的版本较新，请更新这台电脑上的 Tenon App"));
  });
});

const rt = (discoveryStatus: Runtime["discoveryStatus"]): Runtime => ({
  type: "Runtime", id: "rt", deviceId: "d", harness: "demo", accountId: "local", models: [], discoveryStatus,
  capabilities: {
    resume: false, steer: false, sessionMcp: false, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
    subSessions: false, usageReport: false, reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: [],
  },
});

async function connect(daemon: MockDaemon) {
  const updates: (ListRuntimesResult | RuntimeUpdated)[] = [];
  const client = new ProtocolClient({ open: daemon.open, onRuntimes: (update) => updates.push(update) });
  client.start();
  await settle();
  return { client, updates };
}

describe("协议 v4", () => {
  it("目录推送和刷新返回的 Runtime 按收帧顺序交给 onRuntimes", async () => {
    const daemon: MockDaemon = new MockDaemon({
      runtimes: [rt("not-installed")],
      commands: {
        RefreshRuntime: async () => {
          daemon.setRuntime(rt("discovering"));
          await settle();
          return daemon.setRuntime(rt("ready"));
        },
      },
    });
    const { client, updates } = await connect(daemon);
    await client.request({ type: "ListRuntimes", subscribe: true });
    const result = await client.request({ type: "RefreshRuntime", runtimeId: "rt" });
    expect(result.discoveryStatus).toBe("ready");
    expect(updates.map((u) => u.type === "ListRuntimesResult" ? "list" : u.runtime.discoveryStatus))
      .toEqual(["list", "discovering", "ready", "ready"]);
    client.stop();
  });

  it("无人值守只自动选临时许可，“总是允许”仍等用户", async () => {
    const daemon = new MockDaemon();
    const session = daemon.createSession("p", "rt");
    const { client } = await connect(daemon);
    const updated = await client.request({ type: "SetUnattended", sessionId: session.id, enabled: true });
    expect(updated.unattended).toBe(true);
    const base = { type: "approval", turnId: "t", parentItemId: "tool", status: "pending", prompt: "?" } as const;
    void daemon.request(session.id, { ...base, id: "once", options: ["allowSession", "allowOnce", "deny"] });
    void daemon.request(session.id, { ...base, id: "always", options: ["allowAlways", "deny"] });
    const { items } = await client.request({ type: "GetSnapshot", sessionId: session.id });
    expect(items).toEqual([
      expect.objectContaining({ id: "once", status: "answered", decision: "allowOnce", decidedBy: "unattended" }),
      expect.objectContaining({ id: "always", status: "pending" }),
    ]);
    client.stop();
  });

  it("省略项目时分配临时工作区；分叉只接受空闲会话并记录来源", async () => {
    const daemon = new MockDaemon();
    const { client } = await connect(daemon);
    const session = await client.request({ type: "CreateSession", runtimeId: "rt", title: "修复" });
    const { projects } = await client.request({ type: "ListProjects" });
    expect(projects).toEqual([expect.objectContaining({ id: session.projectId, kind: "scratch" })]);

    const { turn } = daemon.startTurn(session.id, "你好", undefined, false);
    const at = { kind: "turn", id: turn.id } as const;
    await expect(client.request({ type: "ForkSession", sessionId: session.id, at })).rejects.toBeInstanceOf(RequestError);
    daemon.endTurn(session.id, turn.id, "completed");
    const fork = await client.request({ type: "ForkSession", sessionId: session.id, at });
    expect(fork).toMatchObject({ projectId: session.projectId, title: "修复（分叉）", forkedFrom: { sessionId: session.id, at, method: "replay" } });
    client.stop();
  });

  it("委派工具注入同时受会话授权、会话开关和全局开关约束", async () => {
    const daemon = new MockDaemon();
    const { client } = await connect(daemon);
    const open = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "rt" });
    const denied = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "rt", canDelegate: false });
    expect((await client.request({ type: "GetSessionInjections", sessionId: open.id })).totalEstimatedTokens).toBe(520);
    await expect(client.request({ type: "SetDelegationTools", sessionId: denied.id, enabled: true }))
      .rejects.toMatchObject({ error: { code: "DelegationNotAllowed" } });
    await client.request({ type: "SetGlobalDelegationTools", enabled: false });
    expect(await client.request({ type: "GetSessionInjections", sessionId: open.id })).toMatchObject({
      delegationToolsEnabled: false, sessionDelegationTools: true, globalDelegationTools: false, totalEstimatedTokens: 0,
    });
    client.stop();
  });
});

describe("跨机能力协商", () => {
  it("基础中继即使声明 artifactFiles 也不发文件请求", async () => {
    const daemon = new MockDaemon({ relayTier: "ordinary", features: { artifactFiles: true, artifacts: true } });
    const { client } = await connect(daemon);
    await expect(client.request({ type: "ReadArtifactFile", sessionId: "s", source: "file", path: "index.html" }))
      .rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    expect(daemon.received.some(frame => frame.type === "Request")).toBe(false);
    client.stop();
  });

  it.each([{}, { relayTier: "ordinary" as const, features: { artifacts: true, artifactFiles: true, workbench: true, resourceAccess: true } }])("未协商或基础中继拦截工作台命令及引用 %o", async options => {
    const daemon = new MockDaemon(options);
    const { client } = await connect(daemon);
    const message: TopicMessage = { text: "@A", resourceReferences: [{ pluginId: "workbench", kind: "artifact", id: "a", title: "A" }] };
    for (const command of [
      { type: "GrantResource", kind: "todo", id: "t", deviceId: "B" }, { type: "GetTodo", todoId: "t" },
      { type: "ImportTodo", todo: { id: "t", title: "T", status: "pending", sessions: [], createdAt: 1, updatedAt: 1 } },
      { type: "ListTodos" }, { type: "CreateTodo", todoId: "t", title: "T" },
      { type: "UpdateTodo", todoId: "t", status: "completed" }, { type: "DeleteTodo", todoId: "t" },
      { type: "ListArtifacts" }, { type: "GetArtifact", artifactId: "a" }, { type: "DeleteArtifact", artifactId: "a" },
      { type: "ReadArtifactFile", source: "artifact", artifactId: "a", artifactVersion: 1, path: "index.html" },
      { type: "SendTurn", sessionId: "s", ...message }, { type: "OpenTopic", sessionId: "s", message },
    ] satisfies Command[]) {
      await expect(client.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    }
    expect(daemon.received.some(frame => frame.type === "Request")).toBe(false);
    client.stop();
  });

  it("对话电脑只有 resourceAccess 时只接收带 source 的引用", async () => {
    const owner = new MockDaemon({ device: { type: "Device", id: "A", name: "书房" } });
    const daemon = new MockDaemon({ device: { type: "Device", id: "B", name: "客厅" }, features: { resourceAccess: true } });
    const { client } = await connect(daemon);
    const sessionId = daemon.createSession("p", "rt").id;
    const ref = { pluginId: "workbench", kind: "todo", id: "t", title: "T" };
    await expect(client.request({ type: "SendTurn", sessionId, text: "看看", resourceReferences: [ref] }))
      .rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    await expect(client.request({ type: "GetTodo", todoId: "t" })).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    const source = { deviceId: "A", name: "书房", grant: JSON.stringify(["B", "todo", "t"]) };
    daemon.resourcePeers.set("A", owner);
    const send = () => client.request({ type: "SendTurn", sessionId, text: "看看", resourceReferences: [{ ...ref, source }] });
    await expect(send()).rejects.toMatchObject({ error: { code: "PluginUnavailable" } });
    owner.setPlugin("workbench", { type: "PluginInfo", enabled: true, status: "running",
      manifest: { id: "workbench", name: "Workbench", api: 1, entry: "index.js", version: "0.1.0", contributes: {} } });
    await expect(send()).rejects.toMatchObject({ error: { code: "NotFound" } });
    owner.setTodo("t", { id: "t", title: "T", status: "pending", sessions: [], createdAt: 1, updatedAt: 1 });
    await expect(send()).resolves.toMatchObject({ type: "Turn", resourceReferences: [{ ...ref, source }] });
    client.stop();
  });

  it("待办和笔记引用独立协商 workbench，只有产物能力不能发", async () => {
    for (const features of [{ artifacts: true }, { workbench: true }]) {
      const daemon = new MockDaemon({ features });
      const { client } = await connect(daemon);
      const sessionId = daemon.createSession("p", "rt").id;
      daemon.setTodo("t", { id: "t", title: "T", status: "pending", sessions: [], createdAt: 1, updatedAt: 1 });
      const send = client.request({ type: "SendTurn", sessionId, text: "",
        resourceReferences: [{ pluginId: "workbench", kind: "todo", id: "t", title: "T", start: true }] });
      const result = await send.catch(error => error.error);
      expect(result).toMatchObject(features.workbench ? { type: "Turn" } : { code: "PeerUnsupported" });
      client.stop();
    }
  });

  it("Hello 声明全部能力，按 Welcome 取交集；旧 daemon 缺省时全部关闭且不试发配对命令", async () => {
    const old = new MockDaemon();
    const { client } = await connect(old);
    expect(old.received[0]).toMatchObject({ type: "Hello", features: DESKTOP_FEATURES });
    expect(client.features).toEqual({
      sessionWorktree: false,
      peerBinding: false, remoteDelegation: false, delegationSync: false, remoteAttention: false, plugins: false,
      remoteRun: false, agentApproval: false, sessionCollaboration: false, sessionImport: false,
      attachments: false, artifactFiles: false, artifacts: false, workbench: false, resourceAccess: false, sessionImages: false, sessionManagement: false, readSync: false, sessionOrganization: false, delegationGroups: false, lanControl: false, projectDirectories: false, projectSetup: false, assistSettings: false, inputSuggestions: false,
      builtinPlugins: false, resultSubmission: false,
      inputCommands: false, fileSearch: false, messageSearch: false, projectRemoval: false, daemonControl: false, pluginPanels: false,
      usageHistory: false, contextRefresh: false, remoteProjects: false, instructionSettings: false, questionCards: false, steerReferences: false, displaySettings: false, logManagement: false, logExport: false, superAgentSettings: false,
      topics: false, questionBatches: false, questionSkipping: false, remoteMessages: false, backgroundTasks: false, sessionActivity: false, sessionOverview: false, snapshotPaging: false, heartbeat: false, relayControl: false, relayService: false, relayEnrollment: false, hostRoutes: false, directAssist: false, directChannel: false, remoteUpdate: false, peerRelay: false, projectAvatars: false, partners: false, favoriteModels: false, projectPlugins: false, proxySettings: false, sessionDeletion: false,
    });
    await expect(client.request({ type: "ListWorktreeBranches", projectId: "p" })).rejects.toMatchObject({
      error: { code: "PeerUnsupported" },
    });
    await expect(client.request({ type: "CreateSession", runtimeId: "r", projectId: "p", worktree: {} })).rejects.toMatchObject({
      error: { code: "PeerUnsupported" },
    });
    await expect(client.request({ type: "SkipQuestion", sessionId: "s", questionId: "q" })).rejects.toMatchObject({
      error: { type: "CommandError", code: "PeerUnsupported" },
    });
    await expect(client.request({ type: "SteerTurn", sessionId: "s", turnId: "t", text: "hi", skipQuestions: ["q"] }))
      .rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    await expect(client.request({ type: "StopBackgroundTask", sessionId: "s", taskId: "job" })).rejects.toMatchObject({
      error: { type: "CommandError", code: "PeerUnsupported" },
    });
    await expect(client.request({ type: "PairPeer", link: "tenon://pair?x" })).rejects.toMatchObject({
      error: { type: "CommandError", code: "PeerUnsupported" },
    });
    for (const command of [{ type: "ReadArtifactFile", sessionId: "s", source: "file", path: "index.html" }, { type: "ListUsageRequests" }, { type: "GetContextSettings" }, { type: "ListRemoteProjects" },
      { type: "GetUpdateStatus" }, { type: "StartUpdate", updateId: "u", component: "daemon", targetVersion: "0.2.0" }, { type: "GetLogStatus" }, { type: "ClearLogs" }, { type: "ReadLogs" }, { type: "SetTestLogging", enabled: true },
      { type: "UpdateDevice", name: "a" }, { type: "UpdateProject", projectId: "p", icon: null }, { type: "UpdateProject", projectId: "p", pluginIds: ["memory"] as string[] },
      { type: "ListImportableSessions", projectId: "p" }, { type: "ImportSession", projectId: "p", runtimeId: "r", nativeSessionId: "s" },
      { type: "GetProxySettings" }, { type: "SetProxySettings", system: false },
      { type: "SearchMessages", query: "a", limit: 1 }, { type: "SetSuperAgentSettings", sessionId: "s", agentApproval: null }, { type: "DeleteSession", sessionId: "s" }] as const) {
      await expect(client.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    }
    expect(old.received.some((m) => m.type === "Request")).toBe(false);
    client.stop();

    const partial = new MockDaemon({ features: { logManagement: true, displaySettings: true, peerBinding: true, remoteDelegation: true, delegationSync: false, remoteAttention: true } });
    const peers: PeerTarget[] = [];
    const second = new ProtocolClient({ open: partial.open, onPeer: (peer) => peers.push(peer) });
    second.start();
    await settle();
    expect(second.features).toEqual({
      sessionWorktree: false,
      peerBinding: true, remoteDelegation: true, delegationSync: false, remoteAttention: true, plugins: false,
      remoteRun: false, agentApproval: false, sessionCollaboration: false, sessionImport: false,
      attachments: false, artifactFiles: false, artifacts: false, workbench: false, resourceAccess: false, sessionImages: false, sessionManagement: false, readSync: false, sessionOrganization: false, delegationGroups: false, lanControl: false, projectDirectories: false, projectSetup: false, assistSettings: false, inputSuggestions: false,
      builtinPlugins: false, resultSubmission: false,
      inputCommands: false, fileSearch: false, messageSearch: false, projectRemoval: false, daemonControl: false, pluginPanels: false,
      usageHistory: false, contextRefresh: false, remoteProjects: false, instructionSettings: false, questionCards: false, steerReferences: false, displaySettings: true, logManagement: true, logExport: false, superAgentSettings: false,
      topics: false, questionBatches: false, questionSkipping: false, remoteMessages: false, backgroundTasks: false, sessionActivity: false, sessionOverview: false, snapshotPaging: false, heartbeat: false, relayControl: false, relayService: false, relayEnrollment: false, hostRoutes: false, directAssist: false, directChannel: false, remoteUpdate: false, peerRelay: false, projectAvatars: false, partners: false, favoriteModels: false, projectPlugins: false, proxySettings: false, sessionDeletion: false,
    });
    const peer: PeerTarget = { type: "PeerTarget", peerId: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA", deviceId: "b", name: "b", state: "online", outboundEnabled: true };
    partial.broadcast({ type: "PeerUpdated", peer });
    await settle();
    expect(peers).toEqual([peer]);
    // 断线后能力清零，重连时重新协商。
    partial.dropConnections();
    await settle();
    expect(second.features.peerBinding).toBe(false);
    second.stop();
  });
});

describe("登记其他电脑的 relay", () => {
  const relay = { url: "wss://relay.example.com", routeId: "rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq" };
  const peerId = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
  const command = { type: "RegisterPeerTarget" as const, peerId, deviceId: "b", name: "b", pairedClientId: "a" };
  const register = () => ({ type: "PeerTarget" as const, peerId, deviceId: "b", name: "b", state: "connecting" as const, outboundEnabled: true });

  it("本机旧 daemon 只收到带地址、不带 relay 的登记", async () => {
    const old = new MockDaemon({ features: { peerBinding: true }, commands: { RegisterPeerTarget: register } });
    const { client } = await connect(old);
    for (const targets of [{ addresses: [], relay }, { addresses: ["10.0.0.1:1"], relay }, { addresses: [] }]) {
      await expect(client.request({ ...command, ...targets })).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    }
    await client.request({ ...command, addresses: ["10.0.0.1:1"] });
    expect(old.received.filter((m) => m.type === "Request")).toHaveLength(1);
    client.stop();
  });

  it("只向本机声明 peerRelay，协商后可以只登记 relay", async () => {
    const daemon = new MockDaemon({ features: { peerBinding: true, peerRelay: true }, commands: { RegisterPeerTarget: register } });
    const { client } = await connect(daemon);
    await client.request({ ...command, addresses: [], relay });
    expect(daemon.received.at(-1)).toMatchObject({ command: { addresses: [], relay } });
    const other = new ProtocolClient({ hostId: "other", open: daemon.open });
    other.start();
    await settle();
    expect(daemon.received.at(-1)).toMatchObject({ type: "Hello", features: { peerBinding: true, peerRelay: false } });
    expect(other.features.peerRelay).toBe(false);
    client.stop();
    other.stop();
  });
});

describe("插件", () => {
  it("未协商 plugins 时插件命令在本端拒绝，不发给 daemon", async () => {
    const old = new MockDaemon();
    const { client } = await connect(old);
    expect(client.features.plugins).toBe(false);
    await expect(client.request({ type: "ListPlugins", subscribe: true })).rejects.toMatchObject({
      error: { type: "CommandError", code: "PluginsUnsupported" },
    });
    await expect(client.request({ type: "SetSessionPlugins", sessionId: "s", plugins: [] })).rejects.toBeInstanceOf(RequestError);
    expect(old.received.some((m) => m.type === "Request" && m.command.type.includes("Plugin"))).toBe(false);
    client.stop();
  });

  it("未协商 builtinPlugins 时不启停其他电脑的插件，也不改对所有任务生效", async () => {
    const old = new MockDaemon({ features: { plugins: true } });
    const { client } = await connect(old);
    const other = new ProtocolClient({ hostId: "other", open: old.open });
    other.start();
    await settle();
    const command = { type: "SetPluginEnabled" as const, pluginId: "memory", enabled: true };
    await expect(client.request({ ...command, autoBind: true })).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    await expect(other.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    expect(old.received.some((m) => m.type === "Request" && m.command.type === "SetPluginEnabled")).toBe(false);
    client.stop();
    other.stop();
  });

  it("按收帧顺序交付插件列表、命令结果和推送；绑定只在轮次之间生效", async () => {
    const manifest = {
      id: "probe", name: "Probe", version: "0.1.0", api: 1 as const, entry: "dist/main.mjs",
      contributes: { session: { tools: [{ name: "probe_echo", description: "原样返回一段文字。", inputSchema: { type: "object" as const } }] } },
    };
    const daemon = new MockDaemon({ features: { plugins: true }, pluginSource: (path) => (path === "/src/probe" ? manifest : undefined) });
    const updates: string[] = [];
    const client = new ProtocolClient({
      open: daemon.open,
      onPlugins: (update) => updates.push(update.type === "PluginList"
        ? `list:${update.plugins.length}` : `${update.pluginId}:${update.plugin?.status ?? "removed"}`),
    });
    client.start();
    await settle();
    expect(client.features.plugins).toBe(true);
    await client.request({ type: "ListPlugins", subscribe: true });
    const preview = await client.request({ type: "InspectPlugin", path: "/src/probe" });
    expect(preview.estimatedTokens).toBeGreaterThan(0);
    await client.request({ type: "InstallPlugin", path: "/src/probe", digest: preview.digest });
    await client.request({ type: "SetPluginEnabled", pluginId: "probe", enabled: true });
    await settle();
    // 每个命令结果之外，订阅还会收到一条同样的推送。
    expect(updates).toEqual(["list:0", "probe:disabled", "probe:disabled", "probe:running", "probe:running"]);

    const session = await client.request({
      type: "CreateSession", projectId: "p", runtimeId: "rt", plugins: [{ pluginId: "probe" }],
    });
    const injections = await client.request({ type: "GetSessionInjections", sessionId: session.id });
    expect(injections.items.filter((item) => item.source === "plugin:probe").map((item) => item.name)).toEqual(["probe_echo"]);
    daemon.startTurn(session.id, "跑一下", undefined, false);
    await expect(client.request({ type: "SetSessionPlugins", sessionId: session.id, plugins: [] }))
      .rejects.toMatchObject({ error: { code: "SessionBusy" } });
    client.stop();
  });
});

describe("远端 Run", () => {
  const remote = { peerId: "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc" };
  const runtime: Runtime = {
    type: "Runtime", id: "r", deviceId: "host-lab", harness: "codex", accountId: "default", models: [],
    capabilities: {
      resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
      subSessions: true, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: true, fork: false,
      contextCompaction: false, imageInput: false, permissionModes: ["auto"],
    },
  };
  const remoteRuntimes = [{ peerId: remote.peerId, name: "MacBook", runtime, access: "full" as const, remoteExecution: true, remoteExecutionEnabled: true }];
  const sent = (daemon: MockDaemon) => daemon.received.flatMap((m) => (m.type === "Request" ? [m.command] : []));

  it("未协商 remoteRun 时不发目录请求，也不发带 remote 的创建和交接", async () => {
    const old = new MockDaemon({ features: { plugins: true }, remoteRuntimes, runtimes: [{ ...runtime, id: "local" }] });
    const { client } = await connect(old);
    expect(client.features.remoteRun).toBe(false);
    for (const command of [
      { type: "ListRemoteRuntimes" as const },
      { type: "CreateSession" as const, projectId: "p", runtimeId: "r", remote },
      { type: "Handoff" as const, sessionId: "s", toRuntimeId: "r", remote },
    ]) {
      await expect(client.request(command)).rejects.toMatchObject({ error: { code: "RemoteRunUnsupported" } });
    }
    expect(sent(old).filter((command) => command.type === "ListRemoteRuntimes" || "remote" in command)).toEqual([]);
    // 不带 remote 的普通创建照常发送。
    await expect(client.request({ type: "CreateSession", projectId: "p", runtimeId: "local" })).resolves.toMatchObject({ type: "Session" });
    client.stop();
  });

  it("总管设置只改传了的项，null 恢复默认，都没设置时省略整个字段；普通任务不能改", async () => {
    const daemon = new MockDaemon({ features: { plugins: true, superAgentSettings: true }, runtimes: [{ ...runtime, id: "local" }] });
    const manifest = { id: "super-agent", name: "Domo", version: "0.1.0", api: 1 as const, entry: "main.mjs", contributes: { coordinator: true as const } };
    daemon.setPlugin("super-agent", { type: "PluginInfo", manifest, enabled: true, status: "running" });
    const { client } = await connect(daemon);
    const { id: sessionId } = await client.request({ type: "CreateSession", runtimeId: "local", plugins: [{ pluginId: "super-agent" }] });
    const set = async (change: Pick<SetSuperAgentSettings, "agentApproval" | "roleInstructions">) =>
      (await client.request({ type: "SetSuperAgentSettings", sessionId, ...change })).superAgentSettings;
    const role = " 你负责发布 🚀\n\n";
    expect(await set({ roleInstructions: role })).toEqual({ roleInstructions: role });
    expect(await set({ agentApproval: false })).toEqual({ agentApproval: false, roleInstructions: role });
    const { items } = await client.request({ type: "GetSessionInjections", sessionId });
    expect(items.at(-1)).toEqual({ source: "plugin:super-agent", name: "roleInstructions", kind: "prompt", estimatedTokens: 3 });
    expect(await set({ roleInstructions: null })).toEqual({ agentApproval: false });
    expect(await set({ agentApproval: null })).toBeUndefined();
    const plain = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "local" });
    await expect(client.request({ type: "SetSuperAgentSettings", sessionId: plain.id, agentApproval: true })).rejects.toMatchObject({ error: { code: "Forbidden" } });
    client.stop();
  });

  it("会话属性变化用 SessionUpdated 推整份 Session，快照里也是最新值", async () => {
    const daemon = new MockDaemon({ features: { plugins: true }, runtimes: [{ ...runtime, id: "local" }] });
    const { client } = await connect(daemon);
    const session = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "local" });
    const events: SessionEvent[] = [];
    client.subscribe(session.id, { onEvent: (event) => events.push(event), onSnapshot: () => {} });
    await settle();
    await client.request({ type: "SetSessionPlugins", sessionId: session.id, plugins: [{ pluginId: "super-agent" }] });
    await client.request({ type: "SetUnattended", sessionId: session.id, enabled: true });
    await settle();
    const updates = events.filter((event) => event.type === "SessionUpdated");
    expect(updates.map((event) => event.session)).toEqual([
      expect.objectContaining({ plugins: [{ pluginId: "super-agent" }] }),
      expect.objectContaining({ plugins: [{ pluginId: "super-agent" }], unattended: true }),
    ]);
    const snapshot = await client.request({ type: "GetSnapshot", sessionId: session.id });
    expect(snapshot.entities.find((entity) => entity.type === "Session")).toMatchObject({ unattended: true });
    client.stop();
  });

  it("协商后列出远端 Runtime，创建和交接带 remote，回本机不带", async () => {
    const daemon = new MockDaemon({ features: { remoteRun: true }, remoteRuntimes, runtimes: [{ ...runtime, id: "local" }] });
    const { client } = await connect(daemon);
    expect(client.features).toMatchObject({ remoteRun: true });
    expect((await client.request({ type: "ListRemoteRuntimes" })).runtimes).toEqual(remoteRuntimes);
    const session = await client.request({ type: "CreateSession", projectId: "p", runtimeId: "r", remote });
    expect(session.remote).toEqual(remote);
    await settle();
    expect(daemon.sessions.get(session.id)!.run).toMatchObject({ runtimeId: "r", peerId: remote.peerId });
    const next = await client.request({ type: "Handoff", sessionId: session.id, toRuntimeId: "local" });
    expect(next.remote).toBeUndefined();
    expect(await client.request({ type: "Handoff", sessionId: next.id, toRuntimeId: "r", remote })).toMatchObject({ remote });
    expect(sent(daemon).filter((command) => command.type === "Handoff")).toEqual([
      { type: "Handoff", sessionId: session.id, toRuntimeId: "local" },
      { type: "Handoff", sessionId: next.id, toRuntimeId: "r", remote },
    ]);
    client.stop();
  });
});

it("旧端不试发附件、建议和建议设置，仍可单独改名", async () => {
  const daemon = new MockDaemon({ features: { assistSettings: true } });
  const { client } = await connect(daemon);
  const before = daemon.received.length;
  const denied = { error: { code: "PeerUnsupported" } };
  const attachmentId = crypto.randomUUID();
  await expect(client.request({ type: "ReadSessionImage", sessionId: "s", path: "x.png" })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "ReadAttachment", attachmentId })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "UploadAttachment", attachmentId, size: 1, offset: 0, name: "a", data: "YQ==" })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "SendTurn", sessionId: "s", text: "", attachments: [attachmentId] })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "SteerTurn", sessionId: "s", turnId: "t", text: "a", attachments: [attachmentId] })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "SuggestInput", sessionId: "s", turnId: "t" })).rejects.toMatchObject(denied);
  await expect(client.request({ type: "SetAssistSettings", suggestion: { mode: "off" } })).rejects.toMatchObject(denied);
  expect(daemon.received).toHaveLength(before);
  await expect(client.request({ type: "SetAssistSettings", title: { mode: "off" } })).resolves.toMatchObject({ title: { mode: "off" } });
  client.stop();
});

it("插话带引用和基础说明设置要对端支持，不支持时不发出", async () => {
  const features = { sessionCollaboration: true, remoteProjects: true };
  const steer = { type: "SteerTurn", sessionId: "s", turnId: "t", text: "a" } as const;
  const remoteReferences: [{ peerId: string; sessionId: string; title: string }] = [{ peerId: "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc", sessionId: "f", title: "远" }];
  const denied = { error: { code: "PeerUnsupported" } };
  const old = new MockDaemon({ features });
  const { client } = await connect(old);
  const before = old.received.length;
  const refused: Command[] = [{ ...steer, references: ["o"] }, { ...steer, remoteReferences }, { type: "GetInstructionSettings" }, { type: "SetInstructionSettings", base: false }];
  await Promise.all(refused.map((command) => expect(client.request(command)).rejects.toMatchObject(denied)));
  expect(old.received).toHaveLength(before);
  client.stop();

  const next = await connect(new MockDaemon({ features: { instructionSettings: true, steerReferences: true } }));
  await expect(next.client.request({ ...steer, references: ["o"] })).rejects.toMatchObject(denied);
  await expect(next.client.request({ ...steer, remoteReferences })).rejects.toMatchObject(denied);
  await expect(next.client.request({ type: "SetInstructionSettings", questionCards: true })).rejects.toMatchObject(denied);
  await expect(next.client.request({ type: "SetInstructionSettings", base: false })).resolves.toEqual({ type: "InstructionSettings", base: false });
  await expect(next.client.request({ type: "GetInstructionSettings" })).resolves.toMatchObject({ base: false });
  next.client.stop();
});

it("搭档的列表和推送按收帧顺序交付，对端不支持时三个命令和 @ 都不发出", async () => {
  const partner: Partner = { id: "a", name: "审查", runtimeId: "r", config: { modelId: "m" } };
  const old = new MockDaemon();
  const refused = await connect(old);
  for (const command of [{ type: "ListPartners" }, { type: "SavePartner", partner }, { type: "RemovePartner", partnerId: "a" },
    { type: "SendTurn", sessionId: "s", text: "@审查", partners: [partner] }, { type: "SteerTurn", sessionId: "s", turnId: "t", text: "@审查", partners: [partner] }] satisfies Command[]) {
    await expect(refused.client.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
  }
  expect(old.received.filter((message) => message.type === "Request")).toEqual([]);
  refused.client.stop();

  const seen: string[][] = [];
  const daemon = new MockDaemon({ features: { partners: true } });
  const client = new ProtocolClient({ open: daemon.open, onPartners: (partners) => seen.push(partners.map(({ name }) => name)) });
  client.start();
  await settle();
  await client.request({ type: "ListPartners" });
  await client.request({ type: "SavePartner", partner });
  daemon.broadcast({ type: "PartnersUpdated", partners: [{ ...partner, name: "改名" }] });
  await settle();
  // 保存先推送，再返回列表。
  expect(seen).toEqual([[], ["审查"], ["审查"], ["改名"]]);
  client.stop();
});

it("常用模型存到对方电脑，不支持时不发出", async () => {
  const command = { type: "SetFavoriteModels", runtimeId: "rt", modelIds: ["b"] } satisfies Command;
  const old = await connect(new MockDaemon());
  await expect(old.client.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
  old.client.stop();
  const next = await connect(new MockDaemon({ features: { favoriteModels: true }, runtimes: [rt("ready")] }));
  await expect(next.client.request(command)).resolves.toMatchObject({ type: "Runtime", favoriteModelIds: ["b"] });
  next.client.stop();
});

it("旧 daemon 缺少协作能力时本端拒绝引用、多项目绑定和作答，不能删字段退回普通消息", async () => {
  const daemon = new MockDaemon({ features: { plugins: true } });
  const { client } = await connect(daemon);
  const before = daemon.received.length;
  const old = { error: { code: "PeerUnsupported" } };
  await expect(client.request({ type: "SendTurn", sessionId: "s", text: "reply", references: ["old"] })).rejects.toMatchObject(old);
  await expect(client.request({ type: "DecideDelegation", sessionId: "s", delegationId: "d", decision: "deny" })).rejects.toMatchObject(old);
  await expect(client.request({ type: "CreateSession", runtimeId: "r", projectId: "p",
    plugins: [{ pluginId: "super-agent", projectIds: ["p", "q"] }] })).rejects.toMatchObject(old);
  expect(daemon.received).toHaveLength(before);
  client.stop();
});

describe("任务管理", () => {
  it("旧 daemon 缺能力位时不试发新命令和订阅", async () => {
    const daemon = new MockDaemon();
    const { client } = await connect(daemon);
    for (const command of [
      { type: "UpdateSession", sessionId: "s", title: "x" }, { type: "AddProject", path: "/a" },
      { type: "ListSessions", includeArchived: true }, { type: "ListSessions", subscribe: true }, { type: "ListProjects", subscribe: true },
    ] as const) {
      await expect(client.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    }
    expect(daemon.received.filter((message) => message.type === "Request")).toEqual([]);
    client.stop();
  });

  it("订阅后列表变化时推送；归档连下级一起从列表略去，新一轮自动回来", async () => {
    const daemon = new MockDaemon({ features: { sessionManagement: true } });
    const changed: string[] = [];
    const client = new ProtocolClient({ open: daemon.open, onListChanged: (list) => changed.push(list) });
    client.start();
    await settle();
    await client.request({ type: "ListSessions", subscribe: true });
    await client.request({ type: "ListProjects", subscribe: true });
    const parent = daemon.createSession("p", "rt");
    const child = daemon.createSession("p", "rt", { delegatedFrom: { sessionId: parent.id, delegationId: "d" } });
    const other = daemon.createSession("p", "rt");
    await client.request({ type: "AddProject", path: "/work/app" });
    await settle();
    expect(changed).toEqual(["sessions", "sessions", "sessions", "projects"]);

    const listed = async (includeArchived?: boolean) =>
      (await client.request({ type: "ListSessions", ...(includeArchived ? { includeArchived } : {}) })).sessions.map((s) => s.id);
    daemon.startTurn(child.id, "忙", undefined, false);
    await expect(client.request({ type: "UpdateSession", sessionId: parent.id, archived: true }))
      .rejects.toMatchObject({ error: { code: "SessionBusy" } });
    daemon.endTurn(child.id, daemon.sessions.get(child.id)!.activeTurn!.id, "completed");
    await client.request({ type: "UpdateSession", sessionId: parent.id, archived: true });
    expect(await listed()).toEqual([other.id]);
    expect(await listed(true)).toEqual([other.id, child.id, parent.id]);
    daemon.startTurn(child.id, "再来", undefined, false);
    expect(await listed()).toEqual([other.id, child.id, parent.id]);
    client.stop();
  });
});

it("旧 daemon 缺多机能力时不试发新命令，远端添加项目额外要求 projectDirectories", async () => {
  const daemon = new MockDaemon({ features: { sessionManagement: true } });
  const remote = new ProtocolClient({ hostId: "remote", open: daemon.open });
  remote.start();
  await settle();
  try {
    for (const command of [
      { type: "SetLanEnabled", enabled: true }, { type: "GetRelayStatus" }, { type: "SetRelay", enabled: true },
      { type: "ListDirectory" }, { type: "AddProject", path: "/app" },
      { type: "PreviewProject", path: "/app" }, { type: "CreateDirectory", parent: "/", name: "app" },
      { type: "AddProject", path: "/app", settings: { avatarSource: "auto" } },
      { type: "UpdateProject", projectId: "p", expectedAvatarId: "f".repeat(64) },
      { type: "UpdateProject", projectId: "p", avatarShape: "octagon" },
      { type: "UpdateProject", projectId: "p", letterColor: null },
      { type: "UpdateProject", projectId: "p", imageBackground: "dark" },
      { type: "GetAssistSettings" }, { type: "SetAssistSettings", title: { mode: "off" } },
    ] as const) {
      await expect(remote.request(command)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
    }
    expect(daemon.received.filter((message) => message.type === "Request")).toHaveLength(0);
  } finally {
    remote.stop();
  }
  const { client } = await connect(daemon);
  await expect(client.request({ type: "AddProject", path: "/app" })).resolves.toMatchObject({ type: "Project", path: "/app" });
  client.stop();
});

it("单条订阅失败按退避重试，沿用游标，退订和停止后不再尝试", async () => {
  vi.useFakeTimers();
  const subscribe = vi.fn<(command: Subscribe) => never>(() => { throw new Error("busy"); });
  const daemon = new MockDaemon({ commands: { Subscribe: subscribe } });
  const client = new ProtocolClient({ open: daemon.open, reconnectDelaysMs: [100, 200] });
  const handlers = { onEvent: () => {}, onSnapshot: () => {} };
  try {
    client.start();
    const cancel = client.subscribe("s", handlers, 7);
    await vi.advanceTimersByTimeAsync(99);
    expect(subscribe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(subscribe).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribe).toHaveBeenNthCalledWith(3, { type: "Subscribe", sessionId: "s", cursor: 7 });
    cancel();
    await vi.advanceTimersByTimeAsync(500);
    expect(subscribe).toHaveBeenCalledTimes(3);
    client.subscribe("s", handlers);
    await vi.advanceTimersByTimeAsync(0);
    client.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(subscribe).toHaveBeenCalledTimes(4);
  } finally {
    client.stop();
    vi.useRealTimers();
  }
});
