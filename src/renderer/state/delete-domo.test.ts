import type { PeerFeatures, PluginInfo } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { domoDeleteImpact, loadHostSessionsWithArchived } from "../components/settings/delete-domo-dialog";
import { MockDaemon } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { deleteSession, openSession, openSuperAgentSettings, startClients, stopClients } from "./actions";
import { clientFor } from "./connections";
import { setRoleDraft, useRoleDrafts } from "./role-drafts";
import { usePanels } from "./panels";
import { useShell } from "./shell";
import { LOCAL_HOST, useApp } from "./store";
import { useUsageState } from "./usage";

const B = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
let local: MockDaemon;
let remote: MockDaemon;

vi.mock("../lib/mock/scenario", () => ({
  createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon: local }, { id: B, name: "B", daemon: remote }],
}));
vi.mock("../lib/port-transport", () => ({
  openPortTransport: async (hostId: string, handlers: TransportHandlers, route: Route) => (hostId === LOCAL_HOST ? local : remote).open(handlers, route),
}));

const coordinator: PluginInfo = {
  type: "PluginInfo",
  enabled: true,
  builtin: true,
  status: "running",
  manifest: {
    api: 1,
    id: "super-agent",
    name: "Domo",
    version: "1.0.0",
    entry: "index.js",
    contributes: { coordinator: true },
  },
};

function makeDaemon(name: string, features: PeerFeatures) {
  const daemon = new MockDaemon({
    projects: [{ type: "Project", id: "p", deviceId: name, name: "p", path: `/${name}/p` }],
    runtimes: [{
      type: "Runtime", id: "r", deviceId: name, harness: "claude", accountId: "a", models: [],
      capabilities: {
        resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
        subSessions: false, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: false, fork: false,
        contextCompaction: false, imageInput: false, permissionModes: ["auto"],
      },
    }],
    device: { type: "Device", id: name, name },
    features: { sessionManagement: true, sessionOrganization: true, superAgentSettings: true, plugins: true, topics: true, sessionDeletion: true, ...features },
  });
  daemon.setPlugin("super-agent", coordinator);
  return daemon;
}

async function setup(localFeatures: PeerFeatures = {}) {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  local = makeDaemon("A", localFeatures);
  remote = makeDaemon("B", {});

  const domo = local.createSession("scratch:domo", "r", {
    title: "发版管家",
    plugins: [{ pluginId: "super-agent", projectIds: ["p"] }],
  });
  const topic = local.createSession(domo.projectId, "r", { title: "话题一", topicOf: domo.id, canDelegate: false });
  const pinnedTask = local.createSession("p", "r", {
    title: "置顶本机任务",
    pinned: true,
    pin: { scope: "global", at: 1 },
    delegatedFrom: { sessionId: domo.id, delegationId: "d1" },
  });
  const nestedTask = local.createSession("p", "r", {
    title: "二级本机任务",
    delegatedFrom: { sessionId: pinnedTask.id, delegationId: "d2" },
    background: true,
  });
  const forked = local.createSession("p", "r", {
    title: "独立分叉",
    forkedFrom: { sessionId: pinnedTask.id, at: { kind: "turn", id: "t1" }, throughSeq: 1, method: "native", replayedTokens: 0 },
  });
  const regular = local.createSession("p", "r", { title: "普通对话" });
  const remoteTask = remote.createSession("p", "r", {
    title: "跨机任务",
    delegatedFrom: { sessionId: domo.id, delegationId: "dr", deviceId: "A", peerId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQ" },
  });

  startClients(true);
  await vi.waitFor(() => {
    expect(useApp.getState().hosts[LOCAL_HOST]?.connection.status).toBe("open");
    expect(useApp.getState().hosts[B]?.connection.status).toBe("open");
    expect(useApp.getState().sessions[domo.id]).toBeDefined();
    expect(useApp.getState().sessions[nestedTask.id]).toBeDefined();
    expect(useApp.getState().sessions[remoteTask.id]).toBeDefined();
  });

  return { domo, topic, pinnedTask, nestedTask, forked, regular, remoteTask };
}

afterEach(() => {
  stopClients();
  vi.unstubAllGlobals();
});

it("MockDaemon 拒绝归档 Domo，支持统计影响范围（含置顶本机任务、跨机任务与进行中工作，不含分叉）", async () => {
  const { domo, topic, pinnedTask, nestedTask } = await setup();

  await expect(clientFor(LOCAL_HOST).request({ type: "UpdateSession", sessionId: domo.id, archived: true }))
    .rejects.toMatchObject({ error: { code: "Forbidden" } });
  // 话题仍可归档。
  expect((await clientFor(LOCAL_HOST).request({ type: "UpdateSession", sessionId: topic.id, archived: true })).archived).toBe(true);

  // 给 Domo 写入一条进行中轮次和一条跨机委派卡片。
  useApp.setState((state) => ({
    sessions: {
      ...state.sessions,
      [pinnedTask.id]: { ...state.sessions[pinnedTask.id]!, activeTurnId: "turn-1" },
      [domo.id]: {
        ...state.sessions[domo.id]!,
        items: [{
          type: "delegation",
          id: "item-r1",
          turnId: "t1",
          status: "running",
          task: "remote work",
          notification: "after_turn",
          delegation: {
            type: "Delegation",
            id: "dr",
            rootSessionId: domo.id,
            parentSessionId: domo.id,
            childSessionId: "remote-child",
            depth: 1,
            deviceId: "B",
            runtimeId: "r",
            projectId: "p",
            state: "running",
            revision: 0,
            targetPeerId: B,
          },
        }],
      },
    },
  }));

  const impact = domoDeleteImpact(useApp.getState(), domo.id);
  expect(impact).toEqual({
    topics: 1,
    localTasks: 2, // pinnedTask + nestedTask，不含 forked
    remoteTasks: 1,
    runningCount: 2, // pinnedTask activeTurnId + nestedTask background
  });
  expect(nestedTask.background).toBe(true);
});

it("删除 Domo 后原子清理全部本地状态与附属 store 并安全切离 Domo 设置页，保留分叉与普通对话", async () => {
  const { domo, topic, pinnedTask, nestedTask, forked, regular } = await setup();

  openSuperAgentSettings(domo.id);
  setRoleDraft(domo.id, "尚未保存的长期要求");
  usePanels.setState((s) => ({ places: { ...s.places, [domo.id]: { open: true, width: 360, tabs: [] } } }));
  useUsageState.setState((s) => ({ records: { ...s.records, [domo.id]: [] } }));
  useShell.setState((s) => ({ expanded: { ...s.expanded, [`topics:${domo.id}`]: true }, quietTopics: { ...s.quietTopics, [topic.id]: true } }));

  await deleteSession(domo.id);

  const after = useApp.getState();
  for (const id of [domo.id, topic.id, pinnedTask.id, nestedTask.id]) {
    expect(after.sessions[id]).toBeUndefined();
    expect(after.sessionOrder).not.toContain(id);
  }
  expect(after.sessions[forked.id]).toBeDefined();
  expect(after.sessions[regular.id]).toBeDefined();
  expect(after.selectedId).toBeNull();
  expect(after.page).toBeUndefined();
  expect(useRoleDrafts.getState()[domo.id]).toBeUndefined();
  expect(usePanels.getState().places[domo.id]).toBeUndefined();
  expect(useUsageState.getState().records[domo.id]).toBeUndefined();
  expect(useShell.getState().expanded[`topics:${domo.id}`]).toBeUndefined();
  expect(useShell.getState().quietTopics[topic.id]).toBeUndefined();
});

it("收到远端 SessionsDeleted 推送时，当前正打开被删话题也能立刻清理并退出", async () => {
  const { domo, topic, pinnedTask, regular } = await setup();
  openSession(topic.id, LOCAL_HOST);
  expect(useApp.getState().selectedId).toBe(topic.id);

  local.broadcast({ type: "SessionsDeleted", sessionIds: [domo.id, topic.id, pinnedTask.id] });
  await vi.waitFor(() => {
    expect(useApp.getState().sessions[topic.id]).toBeUndefined();
  });
  expect(useApp.getState().selectedId).toBeNull();
  expect(useApp.getState().sessions[regular.id]).toBeDefined();
});

it("旧版 daemon 未协商 sessionDeletion 时拒绝发送 DeleteSession", async () => {
  const { domo } = await setup({ sessionDeletion: false });
  await expect(deleteSession(domo.id)).rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
  expect(useApp.getState().sessions[domo.id]).toBeDefined();
});

it("归档唯一话题后通过 ListSessions(includeArchived) 仍准确统计该话题且不计入运行中", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  local = makeDaemon("A", {});
  remote = makeDaemon("B", {});

  const domo = local.createSession("scratch:domo", "r", {
    title: "归档统计测试",
    plugins: [{ pluginId: "super-agent", projectIds: ["p"] }],
  });
  // 创建唯一话题并直接标为已归档，模拟重连后前端内存列表里没有该已归档话题的场景。
  const archivedTopic = local.createSession(domo.projectId, "r", {
    title: "唯一已归档话题",
    topicOf: domo.id,
    canDelegate: false,
    archived: true,
    background: true,
  });
  const hiddenTask = local.createSession("p", "r", {
    title: "已归档话题下的隐藏任务",
    delegatedFrom: { sessionId: archivedTopic.id, delegationId: "d-hidden" },
  });

  startClients(true);
  await vi.waitFor(() => {
    expect(useApp.getState().hosts[LOCAL_HOST]?.connection.status).toBe("open");
    expect(useApp.getState().sessions[domo.id]).toBeDefined();
  });

  // 前端普通列表不包含已归档话题及其隐藏任务。
  expect(useApp.getState().sessions[archivedTopic.id]).toBeUndefined();
  expect(useApp.getState().sessions[hiddenTask.id]).toBeUndefined();
  expect(domoDeleteImpact(useApp.getState(), domo.id)).toEqual({ topics: 0, localTasks: 0, remoteTasks: 0, runningCount: 0 });

  // 打开弹窗时拉取含归档的会话列表，合并统计应准确识别并按 id 去重，且已归档不计入运行中。
  const extra = await loadHostSessionsWithArchived(LOCAL_HOST);
  expect(domoDeleteImpact(useApp.getState(), domo.id, extra)).toEqual({
    topics: 1,
    localTasks: 1,
    remoteTasks: 0,
    runningCount: 0,
  });
});
