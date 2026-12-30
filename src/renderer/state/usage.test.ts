import type { Runtime } from "@tenonade/protocol";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { commandError, MockDaemon } from "../lib/mock/mock-daemon";
import { KEPT_REQUESTS, turnUsage } from "../lib/usage";
import { toastManager } from "../components/ui/toast";
import { startClients, stopClients } from "./actions";
import { LOCAL_HOST, useApp } from "./store";
import { canRefreshContext, getContextSettings, refreshBlocked, refreshContext, setContextSettings, useUsageState, watchUsage } from "./usage";

let daemon: MockDaemon;
vi.mock("../lib/mock/scenario", () => ({ createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon }] }));

const runtime = { type: "Runtime", id: "r", deviceId: "A", harness: "claude", accountId: "a", models: [], capabilities: {} } as unknown as Runtime;
const plugin = {
  type: "PluginInfo", enabled: true, status: "running",
  manifest: { id: "super-agent", name: "S", version: "1", api: 1, entry: "m.mjs", contributes: { coordinator: true } },
} as const;
const lists = () => daemon.received.flatMap((message) =>
  message.type === "Request" && message.command.type === "ListUsageRequests" ? [message.command] : []);
const asked = (type: string) => daemon.received.filter((message) => message.type === "Request" && message.command.type === type).length;

let unwatch: (() => void) | undefined;
async function open(plugins?: { pluginId: string }[], features = {}) {
  daemon = new MockDaemon({
    projects: [{ type: "Project", id: "p", deviceId: "A", name: "p", path: "/p" }], runtimes: [runtime],
    features: { sessionManagement: true, plugins: true, usageHistory: true, contextRefresh: true, ...features },
  });
  daemon.setPlugin("super-agent", plugin);
  const { id } = daemon.createSession("p", "r", plugins && { plugins });
  daemon.startRun(id);
  startClients(true);
  await vi.waitFor(() => expect(useApp.getState().sessions[id]?.stream).toBe("live"));
  await vi.waitFor(() => expect(useApp.getState().hosts.local.plugins).toHaveLength(1));
  return id;
}
const report = (id: string, output: number, used = 10) => daemon.append(id, {
  type: "UsageUpdated", runId: daemon.sessions.get(id)!.run!.id, inputTokens: 1, outputTokens: output,
  contextUsedTokens: used, contextLimitTokens: 100, request: { at: output, inputTokens: 1, outputTokens: output },
});
const outputs = (id: string) => useUsageState.getState().records[id]?.map((record) => record.request.outputTokens);

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});
afterEach(() => {
  unwatch?.();
  stopClients();
  vi.unstubAllGlobals();
});

it("打开时翻完全部历史，之后只读新增的部分", async () => {
  const id = await open();
  for (let i = 1; i <= 1_100; i++) daemon.sessions.get(id)!.requests.push({ sessionId: id, runtimeId: "r", runId: "x", request: { at: i, inputTokens: 1, outputTokens: i } });
  unwatch = watchUsage(id);
  await vi.waitFor(() => expect(outputs(id)).toHaveLength(1_100));
  expect(outputs(id)![0]).toBe(1_100);
  expect(lists()).toHaveLength(3);
  report(id, 1_101);
  await vi.waitFor(() => expect(outputs(id)![0]).toBe(1_101));
  expect(outputs(id)).toHaveLength(1_101);
  expect(lists().slice(3).every((command) => command.cursor === undefined && command.limit === 50)).toBe(true);
  // 普通任务不查询能否整理。
  expect(asked("GetContextStatus")).toBe(0);
});

it("新增后仍只留 daemon 保留的条数，最早一轮按新的边界判断", async () => {
  const id = await open();
  // 最早的 t0 只有一条，新增一条后被删掉，t1 成为不完整的最早一轮。
  for (let i = 0; i < KEPT_REQUESTS; i++) daemon.sessions.get(id)!.requests.push({
    sessionId: id, runtimeId: "r", runId: "x", turnId: i === 0 ? "t0" : i <= 2 ? "t1" : "t2", request: { at: i, inputTokens: 1, outputTokens: 1 },
  });
  unwatch = watchUsage(id);
  await vi.waitFor(() => expect(outputs(id)).toHaveLength(KEPT_REQUESTS));
  const output = (turnId: string) => turnUsage(useUsageState.getState().records[id]!, turnId).output;
  expect(output("t1")).toBe(2);
  report(id, 7);
  await vi.waitFor(() => expect(outputs(id)![0]).toBe(7));
  expect(outputs(id)).toHaveLength(KEPT_REQUESTS);
  expect(output("t0")).toBeUndefined();
  expect(output("t1")).toBeUndefined();
});

it("本次已读到最后一页时不复活 daemon 已裁剪的早期请求", async () => {
  const id = await open();
  for (let i = 1; i <= 3; i++) report(id, i);
  unwatch = watchUsage(id);
  await vi.waitFor(() => expect(outputs(id)).toEqual([3, 2, 1]));
  daemon.sessions.get(id)!.requests.splice(0, 2);
  report(id, 4);
  await vi.waitFor(() => expect(outputs(id)).toEqual([4, 3]));
});

it("旧版本的电脑不读取用量", async () => {
  const id = await open([{ pluginId: "super-agent" }], { usageHistory: false, contextRefresh: false });
  unwatch = watchUsage(id);
  report(id, 5);
  await vi.waitFor(() => expect(useApp.getState().sessions[id]!.usage).toBeDefined());
  expect(lists()).toHaveLength(0);
  expect(asked("GetContextStatus")).toBe(0);
});

it("总管快满时提示，正在回复时说明原因，整理后占用清空、对话保留", async () => {
  const id = await open([{ pluginId: "super-agent" }]);
  unwatch = watchUsage(id);
  const { turn } = daemon.startTurn(id, "做到哪了", undefined, false);
  report(id, 5, 82);
  await vi.waitFor(() => expect(useUsageState.getState().context[id]?.suggestRefresh).toBe(true));
  expect(refreshBlocked(useApp.getState(), id)).toBe("等这次回复结束后再整理");
  daemon.endTurn(id, turn.id, "completed");
  await vi.waitFor(() => expect(refreshBlocked(useApp.getState(), id)).toBeUndefined());
  await refreshContext(id);
  await vi.waitFor(() => expect(useUsageState.getState().context[id]?.suggestRefresh).toBe(false));
  const slice = useApp.getState().sessions[id]!;
  expect(slice.usage).toBeUndefined();
  expect(slice.items.map((item) => item.type)).toEqual(["userMessage", "contextRefresh"]);
  expect(outputs(id)).toEqual([5]);
});

it("整理时其他电脑上的 Agent 没登录，提示去那台电脑登录；本机的不变", async () => {
  const id = await open([{ pluginId: "super-agent" }]);
  const peerId = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
  vi.spyOn(daemon, "refreshContext").mockImplementation(() => { throw commandError("RuntimeNotLoggedIn", "Runtime authentication required"); });
  const notify = vi.spyOn(toastManager, "add");
  onTestFinished(() => { notify.mockRestore(); });
  await refreshContext(id);
  expect(notify.mock.lastCall![0].description).toBe("Runtime authentication required");
  // 从别的电脑看这台时没有配对记录，电脑名取自目录。
  useApp.setState(({ hosts }) => ({ hosts: { ...hosts, local: { ...hosts.local, peers: [], remoteRuntimes: [
    { peerId, name: "书房电脑", runtime: { ...runtime, id: "far" }, access: "full" },
  ] } } }));
  daemon.update(id, { ...daemon.sessions.get(id)!.session, runtimeId: "far", remote: { peerId } });
  await vi.waitFor(() => expect(useApp.getState().sessions[id]!.session!.remote).toBeDefined());
  await refreshContext(id);
  expect(notify.mock.lastCall![0].description).toContain("请到 书房电脑 上登录 Claude");
});

it("协调插件停用后不能整理，重新启用后再读取状态", async () => {
  const id = await open([{ pluginId: "super-agent" }]);
  unwatch = watchUsage(id);
  await vi.waitFor(() => expect(useUsageState.getState().context[id]).toBeDefined());
  expect(canRefreshContext(useApp.getState(), id)).toBe(true);
  const before = asked("GetContextStatus");
  daemon.setPlugin("super-agent", { ...plugin, enabled: false, status: "disabled" });
  await vi.waitFor(() => expect(canRefreshContext(useApp.getState(), id)).toBe(false));
  report(id, 5, 82);
  await vi.waitFor(() => expect(outputs(id)).toEqual([5]));
  expect(asked("GetContextStatus")).toBe(before);
  daemon.setPlugin("super-agent", plugin);
  await vi.waitFor(() => expect(useUsageState.getState().context[id]?.suggestRefresh).toBe(true));
  expect(canRefreshContext(useApp.getState(), id)).toBe(true);
});

it("读写自动整理的阈值", async () => {
  await open();
  await getContextSettings(LOCAL_HOST);
  expect(useApp.getState().hosts.local.autoRefreshPercent).toBe(65);
  await setContextSettings(LOCAL_HOST, 100);
  expect(useApp.getState().hosts.local.autoRefreshPercent).toBe(100);
  expect(daemon.autoRefreshPercent).toBe(100);
});
