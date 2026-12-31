// Domo 的头像和侧栏的短文字，连一台模拟 daemon。
import type { Command, PeerFeatures } from "@tenonade/protocol";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import type { DesktopBridge, Route } from "../../shared/bridge";
import { MockDaemon } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { toastError } from "../components/ui/toast";
import { createSuperAgent, setAvatar, startClients, stopClients, updateDisplay } from "./actions";
import { useShell } from "./shell";
import { useRoleDrafts } from "./role-drafts";
import { domoLastUserMessageAt, LOCAL_HOST, useApp } from "./store";

let daemon: MockDaemon;
vi.mock("../lib/mock/scenario", () => ({ createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon }] }));
vi.mock("../lib/port-transport", () => ({ openPortTransport: async (_: string, handlers: TransportHandlers, route: Route) => daemon.open(handlers, route) }));

vi.mock("../components/ui/toast", () => ({ toastError: vi.fn<(title: string) => void>() }));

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
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "super-agent", name: "Domo", version: "1.0.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  });
  const boss = daemon.createSession("p", "r", { plugins: [{ pluginId: "super-agent" }] }).id;
  const task = daemon.createSession("p", "r").id;
  prepare(boss);
  startClients(true);
  await vi.waitFor(() => {
    expect(useApp.getState().sessions[task]?.session).toBeDefined();
    expect(host().plugins).toHaveLength(1);
    expect(host().runtimes).toHaveLength(1);
  });
  return { boss, task };
}

function say(id: string, text: string) {
  daemon.startRun(id);
  const { turn } = daemon.startTurn(id, "看一下", undefined, false);
  daemon.append(id, { type: "ItemAdded", item: { type: "agentMessage", id: daemon.id("msg"), turnId: turn.id, status: "completed", text } });
}

afterEach(() => {
  stopClients();
  vi.clearAllMocks();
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

const OLD: PeerFeatures = { superAgentSettings: true, sessionCollaboration: true, topics: true };
const ORGANIZED: PeerFeatures = { ...OLD, sessionOrganization: true };
const sent = (type: Command["type"]) => daemon.received.filter((message) => message.type === "Request" && message.command.type === type);
const sets = () => sent("SetSuperAgentSettings");

it("设置后立即显示，上传的图片不用再读", async () => {
  const { boss } = await start(undefined, ORGANIZED);
  await setAvatar(boss, { type: "image", data: PNG });
  expect(host().avatars).toEqual({ [avatarOf(boss)!]: `data:image/png;base64,${PNG}` });
  await setAvatar(boss, { type: "builtin", name: "bunny", color: "mint" });
  expect(useApp.getState().sessions[boss]!.session!.superAgentSettings).toEqual({ avatar: { type: "builtin", name: "bunny", color: "mint" } });
  await setAvatar(boss, null);
  expect(useApp.getState().sessions[boss]!.session!.superAgentSettings).toBeUndefined();
  expect(reads()).toEqual([]);
});

it("不合格的图片存不进去，原来的不变", async () => {
  const { boss } = await start((id) => daemon.setAvatar(id, { type: "builtin", name: "kite" }), ORGANIZED);
  for (const data of [btoa("GIF89a"), btoa("text"), PNG.replace("=", "A") + "A".repeat(90_000)]) {
    await expect(setAvatar(boss, { type: "image", data })).rejects.toThrow("64 KB");
  }
  expect(useApp.getState().sessions[boss]!.session!.superAgentSettings).toEqual({ avatar: { type: "builtin", name: "kite" } });
});

/** 新建一个 Domo，返回它的 ID。 */
async function create(settings: Parameters<typeof createSuperAgent>[2]) {
  await createSuperAgent(LOCAL_HOST, { runtimeId: "r", title: "发布", plugins: [{ pluginId: "super-agent" }] }, settings);
  return useApp.getState().selectedId!;
}
const session = (id: string) => useApp.getState().sessions[id]!.session!;

it("新建 Domo：名字随创建带上，头像和长期要求一次存好再进入对话，不发消息", async () => {
  const { boss } = await start(undefined, ORGANIZED);
  const id = await create({ avatar: { type: "image", data: PNG }, roleInstructions: "你负责发布" });
  expect(id).not.toBe(boss);
  expect(session(id)).toMatchObject({ title: "发布", titleSource: "user", superAgentSettings: { avatar: { type: "image" }, roleInstructions: "你负责发布" } });
  expect(host().avatars[avatarOf(id)!]).toBe(`data:image/png;base64,${PNG}`);
  expect(sets()).toHaveLength(1);
  expect(sent("SendTurn")).toEqual([]);
  // 没有要存的就不发。
  await create({});
  expect(sets()).toHaveLength(1);
});

it("Domo 已建好但设置没存上：照常进入对话并提示一次，长期要求留作没保存的草稿", async () => {
  await start(undefined, ORGANIZED);
  const id = await create({ avatar: { type: "image", data: btoa("text") }, roleInstructions: "你负责发布" });
  expect(session(id).superAgentSettings).toBeUndefined();
  expect(useRoleDrafts.getState()[id]).toBe("你负责发布");
  expect(vi.mocked(toastError).mock.calls.map(([title]) => title)).toEqual([expect.stringContaining("长期要求留在 Domo 设置里")]);
  await create({ avatar: { type: "image", data: btoa("text") } });
  expect(vi.mocked(toastError).mock.calls[1]![0]).toContain("头像没设置上");
});

it("没建成时抛出，留在原处，也不存设置", async () => {
  await start(undefined, ORGANIZED);
  const before = useApp.getState().sessionOrder;
  await expect(createSuperAgent(LOCAL_HOST, { runtimeId: "r", projectId: "p", title: "发布", plugins: [{ pluginId: "super-agent" }] }, { roleInstructions: "你负责发布" })).rejects.toThrow("不能指定项目");
  expect(useApp.getState()).toMatchObject({ selectedId: null, sessionOrder: before });
  expect(sets()).toEqual([]);
});

const project = () => host().projects.find(({ id }) => id === "p")!;
const projectReads = () => daemon.received.filter((message) => message.type === "Request" && message.command.type === "ReadProjectAvatar");

it("项目图片按 ID 缓存，和 Domo 的互不影响，换成别的种类后去掉", async () => {
  const { boss } = await start((id) => daemon.setAvatar(id, { type: "image", data: JPEG }), { ...ORGANIZED, displaySettings: true, projectAvatars: true });
  await vi.waitFor(() => expect(Object.keys(host().avatars)).toEqual([avatarOf(boss)]));
  await updateDisplay(LOCAL_HOST, "p", { avatar: { type: "image", data: PNG }, color: "teal" });
  const { avatar } = project();
  expect(avatar?.type === "image" && host().avatars[avatar.id]).toBe(`data:image/png;base64,${PNG}`);
  expect(projectReads()).toEqual([]);
  // 列表重读后两张都在，换成图标后只剩 Domo 的，颜色不变。
  await updateDisplay(LOCAL_HOST, "p", { icon: { type: "builtin", name: "rocket" } });
  await vi.waitFor(() => expect(Object.keys(host().avatars)).toEqual([avatarOf(boss)]));
  expect(project()).toMatchObject({ icon: { type: "builtin", name: "rocket" }, color: "teal" });
  expect(project().avatar).toBeUndefined();
});

it("别处换的项目图片，读列表时补读一次", async () => {
  await start(() => {}, { sessionActivity: true, displaySettings: true, projectAvatars: true });
  daemon.updateProject({ projectId: "p", avatar: { type: "image", data: PNG } });
  await vi.waitFor(() => expect(Object.values(host().avatars)).toEqual([`data:image/png;base64,${PNG}`]));
  expect(projectReads()).toHaveLength(1);
});

it("第二行的文字随活动更新，普通任务没有", async () => {
  const { boss, task } = await start((id) => say(id, "先看 **发布** 清单"));
  await vi.waitFor(() => expect(host().activities?.[boss]?.text).toBe("先看 发布 清单"));
  say(task, "普通任务的回复");
  say(boss, "清单已核对");
  await vi.waitFor(() => expect(host().activities?.[boss]?.text).toBe("清单已核对"));
  expect(host().activities?.[task]?.text).toBeUndefined();
});

it("Domo 没有摘要文字时，首次连接和插话也保留用户发送时间", async () => {
  const { boss } = await start((id) => {
    daemon.startRun(id);
    daemon.startTurn(id, "开始");
  });
  const turnId = daemon.sessions.get(boss)!.activeTurn!.id;
  const first = host().activities?.[boss]?.lastUserMessageAt;
  expect(first).toBeDefined();
  daemon.append(boss, { type: "ItemAdded", item: {
    type: "userMessage", id: "more", turnId, status: "completed", text: "补充", startedAt: first! + 100,
  } });
  await vi.waitFor(() => expect(host().activities?.[boss]?.lastUserMessageAt).toBe(first! + 100));
});

it("Domo 的完成通知用侧栏摘要，派出的任务只报失败不报完成", async () => {
  let child = "";
  const { boss } = await start((sessionId) => {
    child = daemon.createSession("p", "r", {
      title: "核对发布", delegatedFrom: { sessionId, delegationId: "release" },
    }).id;
  });
  await vi.waitFor(() => expect(useApp.getState().sessions[child]?.stream).toBe("live"));
  const notify = vi.fn<DesktopBridge["notify"]>();
  vi.stubGlobal("window", { tenon: { notify } });
  useShell.setState({ notifications: true });
  onTestFinished(() => { useShell.setState({ notifications: false }); });
  say(boss, "已核对 **发布** 清单".repeat(24));
  daemon.endTurn(boss, daemon.sessions.get(boss)!.activeTurn!.id, "completed");
  daemon.endTurn(child, daemon.startTurn(child, "检查").turn.id, "completed");
  daemon.endTurn(child, daemon.startTurn(child, "再检查").turn.id, "failed", "找不到清单");
  await vi.waitFor(() => expect(useApp.getState().sessions[child]?.lastTurn?.status).toBe("failed"));
  expect(notify.mock.calls.map(([{ sessionId, body }]) => [sessionId, body])).toEqual([
    [boss, host().activities?.[boss]?.text],
    [child, "这一轮失败了：找不到清单"],
  ]);
});

it("旧 daemon 没有短文字，也不报错", async () => {
  const { boss } = await start((id) => say(id, "看不到的文字"), {});
  await vi.waitFor(() => expect(host().connection.status).toBe("open"));
  expect(host().activities?.[boss]?.text).toBeUndefined();
  expect(useApp.getState().sessions[boss]?.session).toBeDefined();
});

it("旧电脑没有活动摘要时用已加载的用户消息，收到插件消息不提前", async () => {
  const { boss } = await start((id) => {
    daemon.startRun(id);
    const { turn } = daemon.startTurn(id, "继续");
    daemon.append(id, { type: "ItemAdded", item: {
      type: "userMessage", turnId: turn.id, status: "completed", id: "wake", text: "提醒",
      origin: { kind: "plugin", pluginId: "super-agent" }, startedAt: turn.startedAt! + 1000,
    } });
  }, {});
  await vi.waitFor(() => expect(useApp.getState().sessions[boss]?.stream).toBe("live"));
  const time = daemon.sessions.get(boss)!.activeTurn!.startedAt;
  expect(time).toBeDefined();
  expect(domoLastUserMessageAt(useApp.getState(), boss)).toBe(time);
});

it("换项目图片衬底复用原图，切回首字母保留文字渐变", async () => {
  await start(undefined, { displaySettings: true, projectAvatars: true, projectSetup: true, projectDirectories: true });
  await updateDisplay(LOCAL_HOST, "p", { avatar: { type: "image", data: PNG }, imageBackground: "dark", letterColor: "teal" });
  const { avatar } = project();
  expect(project().imageBackground).toBe("dark");
  if (avatar?.type !== "image") throw new Error("Expected uploaded image");
  await expect(updateDisplay(LOCAL_HOST, "p", { imageBackground: "light", expectedAvatarId: "f".repeat(64) })).rejects.toThrow("Project image has changed");
  expect(project().imageBackground).toBe("dark");
  await updateDisplay(LOCAL_HOST, "p", { imageBackground: "light", expectedAvatarId: avatar.id });
  expect(project()).toMatchObject({ avatar, imageBackground: "light" });
  expect(projectReads()).toEqual([]);
  await updateDisplay(LOCAL_HOST, "p", { avatarSource: "initials" });
  expect(project()).toMatchObject({ avatarSource: "initials", letterColor: "teal" });
  expect(project().imageBackground).toBeUndefined();
  await updateDisplay(LOCAL_HOST, "p", { letterColor: null });
  expect(project().letterColor).toBeUndefined();
});

it("只换项目形状时不改变图标，切到图片再切回文字时保留形状", async () => {
  await start(undefined, { displaySettings: true, projectAvatars: true, projectSetup: true, projectDirectories: true });
  const icon = { type: "builtin", name: "folder" } as const;
  await updateDisplay(LOCAL_HOST, "p", { icon });
  await updateDisplay(LOCAL_HOST, "p", { avatarShape: "octagon" });
  expect(project()).toMatchObject({ icon, avatarShape: "octagon" });
  await updateDisplay(LOCAL_HOST, "p", { avatar: { type: "image", data: PNG } });
  await updateDisplay(LOCAL_HOST, "p", { avatarSource: "initials" });
  expect(project()).toMatchObject({ avatarSource: "initials", avatarShape: "octagon" });
});
