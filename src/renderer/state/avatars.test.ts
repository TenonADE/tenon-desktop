// 侧栏 Domo 的头像和短文字，连一台模拟 daemon。
import type { PeerFeatures } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { MockDaemon } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { toastError } from "../components/ui/toast";
import { startClients, stopClients } from "./actions";
import { LOCAL_HOST, useApp } from "./store";

let daemon: MockDaemon;
vi.mock("../lib/mock/scenario", () => ({ createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon }] }));
vi.mock("../lib/port-transport", () => ({ openPortTransport: async (_: string, handlers: TransportHandlers, route: Route) => daemon.open(handlers, route) }));

vi.mock("../components/ui/toast", () => ({ toastError: vi.fn<() => void>() }));

const PNG = "iVBORw0KGgo=";
const JPEG = "/9j/4AAQ";
const host = () => useApp.getState().hosts[LOCAL_HOST]!;
const reads = () => daemon.received.flatMap((message) => message.type === "Request" && message.command.type === "ReadAvatar" ? [message.command] : []);
const avatarOf = (id: string) => {
  const avatar = useApp.getState().sessions[id]?.session?.superAgentSettings?.avatar;
  return avatar?.type === "image" ? avatar.id : undefined;
};

/** 一个 Domo 和一个普通任务，prepare 在连接前执行。 */
async function start(prepare: (boss: string) => void = () => {}, features: PeerFeatures = { sessionActivity: true, superAgentSettings: true }) {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  daemon = new MockDaemon({
    projects: [{ type: "Project", id: "p", deviceId: "A", name: "p", path: "/p" }],
    runtimes: [{
      type: "Runtime", id: "r", deviceId: "A", harness: "claude", accountId: "a", models: [],
      capabilities: {
        resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
        subSessions: false, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: false, fork: false,
        contextCompaction: false, imageInput: false, permissionModes: ["auto"],
      },
    }],
    device: { type: "Device", id: "A", name: "A" },
    features: { sessionManagement: true, plugins: true, ...features },
  });
  daemon.plugins.set("super-agent", {
    type: "PluginInfo", enabled: true, peer: false, status: "running",
    manifest: { id: "super-agent", name: "Domo", version: "1.0.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  });
  const boss = daemon.createSession("p", "r", { plugins: [{ pluginId: "super-agent" }] }).id;
  const task = daemon.createSession("p", "r").id;
  prepare(boss);
  startClients(true);
  await vi.waitFor(() => expect(useApp.getState().sessions[task]?.session).toBeDefined());
  return { boss, task };
}

function say(id: string, text: string) {
  daemon.startRun(id);
  const { turn } = daemon.startTurn(id, "看一下", undefined, false);
  daemon.append(id, { type: "ItemAdded", item: { type: "agentMessage", id: daemon.id("msg"), turnId: turn.id, status: "completed", text } });
}

afterEach(() => {
  stopClients();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("上传的图片按 ID 缓存，列表再变也只读一次", async () => {
  const { boss } = await start((id) => daemon.setAvatar(id, { type: "image", data: PNG }));
  await vi.waitFor(() => expect(host().avatars).toEqual({ [avatarOf(boss)!]: `data:image/png;base64,${PNG}` }));
  daemon.update(boss, { ...useApp.getState().sessions[boss]!.session!, title: "改名" });
  await vi.waitFor(() => expect(useApp.getState().sessions[boss]?.session?.title).toBe("改名"));
  expect(reads()).toEqual([{ type: "ReadAvatar", sessionId: boss }]);
});

it("换了图片再读，旧的去掉；换成内置形象后清空", async () => {
  const { boss } = await start((id) => daemon.setAvatar(id, { type: "image", data: PNG }));
  await vi.waitFor(() => expect(Object.keys(host().avatars)).toHaveLength(1));
  daemon.setAvatar(boss, { type: "image", data: JPEG });
  await vi.waitFor(() => expect(Object.values(host().avatars)).toEqual([`data:image/jpeg;base64,${JPEG}`]));
  expect(Object.keys(host().avatars)).toEqual([avatarOf(boss)]);
  daemon.setAvatar(boss, { type: "builtin", name: "kite" });
  await vi.waitFor(() => expect(host().avatars).toEqual({}));
  expect(reads()).toHaveLength(2);
});

it("没读到时不提示，下次读列表再试", async () => {
  // 会话上有图片 ID，daemon 却找不到图片。
  const { boss } = await start((id) => {
    const session = daemon.setAvatar(id, { type: "image", data: PNG });
    daemon.setAvatar(id, null);
    daemon.update(id, session);
  });
  await vi.waitFor(() => expect(reads()).toHaveLength(1));
  expect(host().avatars).toEqual({});
  daemon.setAvatar(boss, { type: "image", data: PNG });
  await vi.waitFor(() => expect(Object.keys(host().avatars)).toEqual([avatarOf(boss)]));
  expect(toastError).not.toHaveBeenCalled();
});

it("第二行的文字随活动更新，普通任务没有", async () => {
  const { boss, task } = await start((id) => say(id, "先看 **发布** 清单"));
  await vi.waitFor(() => expect(host().agentTexts).toEqual({ [boss]: "先看 发布 清单" }));
  say(task, "普通任务的回复");
  say(boss, "清单已核对");
  await vi.waitFor(() => expect(host().agentTexts).toEqual({ [boss]: "清单已核对" }));
});

it("旧 daemon 没有短文字，也不报错", async () => {
  const { boss } = await start((id) => say(id, "看不到的文字"), {});
  await vi.waitFor(() => expect(host().connection.status).toBe("open"));
  expect(host().agentTexts).toEqual({});
  expect(useApp.getState().sessions[boss]?.session).toBeDefined();
});
