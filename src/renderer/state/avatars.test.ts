// Domo 的头像和侧栏的短文字，连一台模拟 daemon。
import type { AvatarUpdate, PeerFeatures } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { MockDaemon } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { toastError } from "../components/ui/toast";
import { newDraft, sendInput, setAvatar, setDraft, startClients, stopClients, updateDisplay } from "./actions";
import { setInput } from "./outbox";
import { LOCAL_HOST, supportsAvatar, useApp } from "./store";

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
    type: "PluginInfo", enabled: true, peer: false, status: "running",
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
const sets = () => daemon.received.flatMap((message) => message.type === "Request" && message.command.type === "SetSuperAgentSettings" ? [message.command.avatar] : []);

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

/** 新建一个 Domo，返回会话。 */
async function create(avatar?: AvatarUpdate | null) {
  setDraft({ avatar: undefined });
  newDraft({ coordinator: true });
  if (avatar !== undefined) setDraft({ avatar });
  setInput("$agent", { text: "盯着发布", mentions: [] });
  await sendInput("$agent");
  const id = useApp.getState().selectedId!;
  await vi.waitFor(() => expect(daemon.received).toContainEqual(expect.objectContaining({ command: expect.objectContaining({ type: "SendTurn", sessionId: id, text: "盯着发布" }) })));
  return () => useApp.getState().sessions[id]!.session!;
}

it("新建 Domo 随机给一个内置形象，草稿期间不变，建好后设置", async () => {
  await start(undefined, ORGANIZED);
  setDraft({ avatar: undefined });
  newDraft({ coordinator: true });
  const { avatar } = useApp.getState().draft;
  expect(avatar).toMatchObject({ type: "builtin" });
  newDraft();
  newDraft({ coordinator: true });
  expect(useApp.getState().draft.avatar).toEqual(avatar);
  const session = await create(avatar);
  await vi.waitFor(() => expect(session().superAgentSettings).toEqual({ avatar }));
  expect(useApp.getState().draft.avatar).toBeUndefined();
});

it("新建时上传的图片也会设置，恢复默认的不设置", async () => {
  await start(undefined, ORGANIZED);
  const photo = await create({ type: "image", data: PNG });
  await vi.waitFor(() => expect(photo().superAgentSettings?.avatar?.type).toBe("image"));
  await create(null);
  expect(sets()).toHaveLength(1);
});

it("头像没设置上时提示一次，会话和第一条消息不受影响", async () => {
  await start(undefined, ORGANIZED);
  const session = await create({ type: "image", data: btoa("text") });
  await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
  expect(vi.mocked(toastError).mock.calls[0]![0]).toContain("头像没设置上");
  expect(session().superAgentSettings).toBeUndefined();
});

it("旧 daemon 不能保存头像，新建时不发", async () => {
  await start(undefined, OLD);
  expect(supportsAvatar(host())).toBe(false);
  await create({ type: "builtin", name: "kite" });
  expect(sets()).toEqual([]);
  expect(toastError).not.toHaveBeenCalled();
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
