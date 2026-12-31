// 界面动作连模拟 daemon（演示场景，已协商 remoteRun）：新会话和交接带上所选的远端目标。
import type { DesktopBridge } from "../../shared/bridge";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  importSession, listImportableSessions,
  archiveSessions, createPairingOffer, createSuperAgent, changeConfig, inputKey, listArchived, loadGlobalDelegationTools, loadRemoteRuntimes, newDraft, newTopic, openSession, openTopicResult, pairHost, pickHandoff, removeHost, renameSession, restoreSession, sendHandoff, sendInput, setGlobalDelegationTools, setRemoteExecution, setDraft, setLanEnabled, setPage, setPin, setPluginEnabled, startClients, stopClients, stopTurn, addProject, removeProject, sendModeOf, proposalKey, selectSession, startProposal, useProposals,
} from "./actions";
import { toastManager } from "../components/ui/toast";
import { isResult } from "../lib/topics";
import { deleteArtifact, loadArtifacts } from "./workbench";
import { connections } from "./connections";
import { setInput } from "./outbox";
import { snapshotOf } from "../lib/mock/mock-daemon";
import { needOf, rowFacts } from "../lib/row-status";
import { currentPeer, sliceFromSnapshot } from "./session-reducer";
import { canImportSession, isSuperAgent, selectRowStatus, useApp } from "./store";

const MACBOOK = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const onMacbook = { peerId: MACBOOK };

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
}

beforeAll(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  startClients(true);
  await until(() => useApp.getState().hosts.local.remoteRuntimes.length > 0 && useApp.getState().sessionOrder.length > 0);
});
afterAll(() => { stopClients(); vi.unstubAllGlobals(); });

it("只有在线且支持导入的电脑才在已添加的项目上显示入口", () => {
  const { local } = useApp.getState().hosts;
  const project = local.projects.find(({ id }) => id === "p-tenon")!;
  expect(canImportSession(local, project)).toBe(true);
  expect(canImportSession(local, { ...project, kind: "scratch" })).toBe(false);
  expect(canImportSession(local, undefined)).toBe(false);
  expect(canImportSession({ ...local, connection: { status: "closed" } }, project)).toBe(false);
  expect(canImportSession({ ...local, features: { ...local.features, sessionImport: false } }, project)).toBe(false);
});

it("导入工作树的历史，回放和快照都算已读，续聊另算", async () => {
  const list = () => listImportableSessions("local", "p-tenon", new AbortController().signal);
  const row = (await list()).sessions.find((entry) => entry.worktree)!;
  const { id, projectId } = await importSession("local", "p-tenon", row);
  expect(projectId).toBe("p-tenon-ui");
  await until(() => useApp.getState().sessions[id]?.stream === "live");
  const daemon = connections.get("local")!.demo!;
  const log = daemon.sessions.get(id)!.log;
  for (const slice of [useApp.getState().sessions[id]!, sliceFromSnapshot(snapshotOf(id, log))]) {
    expect(slice.lastTurn?.status).toBe("completed");
    expect(rowFacts(slice, 0).unread).toBe(false);
    expect(needOf({ ...slice, lastTurn: { status: "failed", seq: slice.cursor } }, 0)).toBeUndefined();
  }
  expect((await list()).sessions).not.toContainEqual(row);
  const { turn } = daemon.startTurn(id, "继续", undefined, false);
  daemon.endTurn(id, turn.id, "completed");
  await until(() => selectRowStatus(useApp.getState(), id) === "unread");
});

describe("远端 Run 的界面动作", () => {
  it("选中其他电脑上的 Runtime 后，新会话带 remote 并在那台电脑上运行", async () => {
    setDraft({ projectId: "p-tenon", runtimeId: "MacBook:claude:personal", remote: onMacbook });
    setInput("$draft", { text: "在 MacBook 上补测试", mentions: [] });
    await sendInput("$draft");
    const id = useApp.getState().selectedId!;
    expect(useApp.getState().sessions[id]?.session).toMatchObject({ runtimeId: "MacBook:claude:personal", remote: onMacbook });
    await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
    expect(currentPeer(useApp.getState().sessions[id]!)).toBe(MACBOOK);
    await stopTurn(id);
  });

  it("Domo 换 Agent 后发送，留在原对话，交到其他电脑带 remote，交接回本机不带", async () => {
    const { sessions } = useApp.getState();
    const id = Object.values(sessions).find((slice) => slice.session?.title === "Domo 协调（唤醒 token）")!.id;
    // 给原 Agent 选的模型不带过去，用新 Agent 自己的，权限沿用。
    selectSession(id);
    await until(() => useApp.getState().sessions[id]?.stream === "live");
    changeConfig({ modelId: "claude-only", permissionMode: "auto" });
    const send = async (target: Parameters<typeof pickHandoff>[1], text: string) => {
      pickHandoff(id, target);
      expect(useApp.getState().sessions[id]?.session?.runtimeId).not.toBe(target.runtimeId);
      setInput(id, { text, mentions: [] });
      await sendHandoff(id);
      await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
      await stopTurn(id);
      await until(() => useApp.getState().sessions[id]?.activeTurnId === undefined);
    };
    await send({ runtimeId: "MacBook:claude:personal", remote: onMacbook }, "换到 MacBook");
    expect(useApp.getState().selectedId).toBe(id);
    expect(currentPeer(useApp.getState().sessions[id]!)).toBe(MACBOOK);
    expect(useApp.getState().sessions[id]!.session!.config).toEqual({ modelId: "opus", options: { effort: "medium" }, permissionMode: "auto" });
    expect(useApp.getState().nextConfig[id]).toBeUndefined();
    await send({ runtimeId: "rt-codex", remote: undefined }, "换回本机");
    expect(useApp.getState().sessions[id]?.session?.runtimeId).toBe("rt-codex");
    expect(currentPeer(useApp.getState().sessions[id]!)).toBeUndefined();
  });

  it("普通对话选了其他电脑上的 Agent，发送后在新对话里用它运行，原对话不变", async () => {
    const id = Object.values(useApp.getState().sessions).find((slice) => slice.session?.title === "总结这个项目")!.id;
    const before = useApp.getState().sessions[id]!.session!;
    selectSession(id);
    await until(() => useApp.getState().sessions[id]?.stream === "live");
    pickHandoff(id, { runtimeId: "MacBook:claude:personal", remote: onMacbook });
    setInput(id, { text: "在 MacBook 上接着做", mentions: [] });
    await sendHandoff(id);
    const next = useApp.getState().selectedId!;
    expect(next).not.toBe(id);
    expect(useApp.getState().sessions[next]?.session).toMatchObject({ runtimeId: "MacBook:claude:personal", remote: onMacbook, projectId: before.projectId });
    expect(useApp.getState().sessions[id]?.session?.runtimeId).toBe(before.runtimeId);
    await until(() => useApp.getState().sessions[next]?.activeTurnId !== undefined);
    await stopTurn(next);
  });
});

describe("用其他电脑上的 Agent", () => {
  const grok = "MacBook:grok:personal";
  const remote = { peerId: MACBOOK };
  const enabled = () => useApp.getState().hosts.local.remoteRuntimes.find((item) => item.runtime.id === grok)?.remoteExecutionEnabled;

  it("默认关闭，没开启时发送会说明原因；开启后带着 { peerId } 发出，无项目也能用", async () => {
    await loadRemoteRuntimes("local");
    expect(enabled()).toBe(false);
    newDraft({ projectId: null });
    setDraft({ runtimeId: grok, remote });
    setInput("$draft", { text: "看一下登录页", mentions: [] });
    const toast = vi.spyOn(toastManager, "add");
    await sendInput("$draft");
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ description: expect.stringContaining("还没开启") }));
    toast.mockRestore();
    expect(useApp.getState().selectedId).toBeNull();
    expect(await setRemoteExecution("local", MACBOOK, grok, true)).toBe(true);
    expect(enabled()).toBe(true);
    await sendInput("$draft");
    const id = useApp.getState().selectedId!;
    expect(useApp.getState().sessions[id]?.session?.remote).toEqual(remote);
    await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
    await stopTurn(id);
  });

  it("可以关掉；对方不支持的开不了，并提示原因", async () => {
    expect(await setRemoteExecution("local", MACBOOK, grok, false)).toBe(true);
    expect(enabled()).toBe(false);
    const toast = vi.spyOn(toastManager, "add");
    expect(await setRemoteExecution("local", MACBOOK, "MacBook:agy:personal", true)).toBe(false);
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ description: expect.stringContaining("不再提供这个 Agent") }));
    toast.mockRestore();
  });
});

describe("协作开关", () => {
  const settings = () => {
    const { globalDelegationTools: enabled, requireApproval } = useApp.getState().hosts.local;
    return { enabled, requireApproval };
  };

  it("读到两项默认值，改一项不影响另一项", async () => {
    await loadGlobalDelegationTools("local");
    expect(settings()).toEqual({ enabled: true, requireApproval: false });
    await setGlobalDelegationTools("local", { enabled: true, requireApproval: true });
    expect(settings()).toEqual({ enabled: true, requireApproval: true });
    await setGlobalDelegationTools("local", { enabled: false });
    expect(settings()).toEqual({ enabled: false, requireApproval: true });
  });
});

describe("插件页和设置页", () => {
  it("从设置返回对话，消息流还没显示就不算已读", async () => {
    newDraft();
    setDraft({ projectId: "p-tenon", runtimeId: "rt-codex", remote: undefined });
    setInput("$draft", { text: "跑一遍测试", mentions: [] });
    await sendInput("$draft");
    const id = useApp.getState().selectedId!;
    await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
    setPage("settings");
    await stopTurn(id);
    await until(() => useApp.getState().sessions[id]?.activeTurnId === undefined);
    const read = () => (useApp.getState().hosts.local.readSeq[id] ?? 0) >= useApp.getState().sessions[id]!.cursor;
    expect(read()).toBe(false);
    setPage(undefined);
    expect(useApp.getState().selectedId).toBe(id);
    expect(read()).toBe(false);
  });
});

describe("内置工具全局开关", () => {
  it("按电脑缓存全局产物列表，响应推送更新和删除", async () => {
    await setPluginEnabled("local", "workbench", true);
    const { demo, client } = connections.get("local")!;
    const version = { entry: "index.html", version: 1, fileCount: 1, totalBytes: 12, createdAt: 1 };
    const artifact = { id: "a", title: "首页", latestVersion: 1, kind: "html" as const, entry: version.entry,
      fileCount: 1, totalBytes: 12, createdAt: 1, updatedAt: 1, sessions: [], versions: [version] };
    await until(() => useApp.getState().hosts.local.artifactStatus === "ready");
    const original = [...demo!.artifacts.values()];
    demo!.artifacts.clear();
    demo!.artifacts.set("a", artifact);
    await loadArtifacts("local");
    const local = () => useApp.getState().hosts.local;
    expect(local().artifacts).toMatchObject([{ title: "首页" }]);
    demo!.setArtifact("a", { ...artifact, title: "更新", updatedAt: 2 });
    await until(() => local().artifacts?.[0]?.title === "更新");
    expect((await client.request({ type: "GetArtifact", artifactId: "a" })).artifact.versions).toEqual([version]);
    expect(useApp.getState().hosts[MACBOOK]?.artifacts).toBeUndefined();
    await deleteArtifact("local", "a");
    expect(local().artifacts).toEqual([]);
    expect(local().removedArtifacts?.has("a")).toBe(true);
    for (const item of original) demo!.artifacts.set(item.id, item);
    await setPluginEnabled("local", "workbench", false);
    expect(local().artifacts).toBeUndefined();
  });

  it("创建 Domo 不启用记忆，开关同步改变全局绑定", async () => {
    const memory = () => useApp.getState().hosts.local.plugins.find((plugin) => plugin.manifest.id === "memory");
    await createSuperAgent("local", { runtimeId: "rt-codex", title: "发布", plugins: [{ pluginId: "super-agent" }] }, {});
    expect(memory()).toMatchObject({ enabled: false, autoBind: false });
    for (const enabled of [true, false]) {
      await setPluginEnabled("local", "memory", enabled);
      expect(memory()).toMatchObject({ enabled, autoBind: enabled });
    }
  });
});

describe("任务整理", () => {
  const find = (title: string) => Object.values(useApp.getState().sessions).find((slice) => slice.session?.title === title)!;

  it("已归档的对话跨电脑按最近活动倒序，缺更新时间用创建时间，无时间排最后", async () => {
    const local = connections.get("local")!.demo!;
    const remote = connections.get(MACBOOK)!.demo!;
    const recent = local.createSession("p-tenon", "rt-codex", { archived: true, createdAt: 1, updatedAt: 4 });
    const older = local.createSession("p-tenon", "rt-codex", { archived: true, updatedAt: 2 });
    const middle = remote.createSession("p-tenon", "rt-codex", { archived: true, createdAt: 3 });
    const undated = remote.createSession("p-tenon", "rt-codex", { archived: true });
    const expected = [recent.id, middle.id, older.id, undated.id];
    const ids = (await listArchived()).map(({ id }) => id);
    expect(ids.filter((id) => expected.includes(id))).toEqual(expected);
  });

  it("改名和置顶反映到本地；归档后从列表消失并回首页，打开它不会塞回列表，恢复后回来", async () => {
    const { id } = find("登录改成验证码方式");
    const listed = () => useApp.getState().sessionOrder.includes(id);
    await renameSession(id, "登录改版");
    await setPin([id], "global");
    await until(() => useApp.getState().sessions[id]?.session?.title === "登录改版" && !!useApp.getState().sessions[id]?.session?.pinned);

    await until(() => useApp.getState().sessions[id]?.activeTurnId === undefined);
    openSession(id);
    await archiveSessions([id]);
    expect(useApp.getState().selectedId).toBeNull();
    await until(() => !listed());
    expect((await listArchived()).map((session) => session.id)).toContain(id);

    openSession(id);
    expect([useApp.getState().selectedId, listed()]).toEqual([id, false]);
    expect(await restoreSession(id)).toBe(true);
    await until(listed);
  });
});

describe("移除项目", () => {
  it("任务从列表消失，打开着的回首页，草稿改选别的项目；重新添加同一目录后任务回来", async () => {
    const { id } = await addProject("local", "/Users/demo/temp");
    setDraft({ projectId: id, runtimeId: "rt-claude" });
    const daemon = connections.get("local")!.demo!;
    const session = daemon.createSession(id, "rt-claude", { title: "临时任务" });
    await until(() => useApp.getState().sessionOrder.includes(session.id));
    openSession(session.id);
    await removeProject("local", id);
    expect(useApp.getState().selectedId).toBeNull();
    await until(() => !useApp.getState().sessionOrder.includes(session.id));
    await until(() => useApp.getState().draft.projectId !== id);

    expect((await addProject("local", "/Users/demo/temp")).id).toBe(id);
    await until(() => useApp.getState().sessionOrder.includes(session.id));
  });

  it("有任务在进行时拒绝，并给出是哪个任务", async () => {
    const { id } = await addProject("local", "/Users/demo/busy");
    const daemon = connections.get("local")!.demo!;
    const session = daemon.createSession(id, "rt-claude");
    daemon.startTurn(session.id, "忙着", undefined, false);
    await expect(removeProject("local", id)).rejects.toMatchObject({ error: { code: "SessionBusy", sessionId: session.id } });
  });
});

it("进行中的 / 命令排到下一轮，路径和普通文字照常插话", async () => {
  const daemon = connections.get("local")!.demo!;
  const { id } = daemon.createSession("p-tenon", "rt-claude");
  daemon.startTurn(id, "忙着", undefined, false);
  await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
  const mode = (text: string) => sendModeOf(useApp.getState(), id, { text, mentions: [] });
  expect(["/compact", "/probe:echo 你好", "/usr/bin 里有什么", "继续"].map(mode)).toEqual(["queue", "queue", "steer", "steer"]);
});

it("模拟配对和移除不经过真实桌面端的连接通道", async () => {
  const bridge = { pairHost: vi.fn<DesktopBridge["pairHost"]>(), removeHost: vi.fn<DesktopBridge["removeHost"]>() };
  vi.stubGlobal("window", { tenon: bridge });
  await setLanEnabled(true);
  const { link } = await createPairingOffer();
  await removeHost(MACBOOK);
  await expect(pairHost("invalid")).rejects.toThrow("配对链接格式无效");
  const paired = await pairHost(link.replace(/&addr=.*/, "&relay=wss%3A%2F%2Frelay.example.com&route=rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq"));
  expect(paired.id).toBe(MACBOOK);
  await until(() => useApp.getState().hosts[MACBOOK]?.connection.status === "open");
  expect(bridge.pairHost).not.toHaveBeenCalled();
  expect(bridge.removeHost).not.toHaveBeenCalled();
});

describe("新话题", () => {
  const main = () => Object.values(useApp.getState().sessions).find((slice) => slice.session?.title === "Domo：官网改版")!.id;

  it("主对话里选了没发送的权限不带进新话题，在新话题页选过的保留", () => {
    selectSession(main());
    changeConfig({ permissionMode: "full-access" });
    newTopic(main());
    expect(useApp.getState().draft.config).toEqual({ modelId: "opus", permissionMode: "auto" });
    newTopic(main(), { runtimeId: "rt-claude", config: { modelId: "opus", permissionMode: "full-access" } });
    expect(useApp.getState().draft.config).toMatchObject({ permissionMode: "full-access" });
    newDraft();
  });

  it("先沿用主对话的 Agent 和配置，发出第一句才创建；离开后恢复原来的新任务草稿", async () => {
    newDraft();
    setDraft({ projectId: "p-site", runtimeId: "rt-codex" });
    const before = useApp.getState().draft;
    newTopic(main());
    expect(useApp.getState()).toMatchObject({ selectedId: null, draft: { runtimeId: "rt-claude", config: { modelId: "opus", permissionMode: "auto" } } });
    newDraft();
    expect(useApp.getState().draft).toMatchObject({ projectId: before.projectId, runtimeId: before.runtimeId });

    newTopic(main());
    const count = useApp.getState().sessionOrder.length;
    const key = inputKey(useApp.getState());
    setInput(key, { text: "先聊聊域名", mentions: [] });
    await sendInput(key);
    const { selectedId, sessions, sessionOrder, draft } = useApp.getState();
    expect(sessions[selectedId!]?.session).toMatchObject({ topicOf: main(), runtimeId: "rt-claude", config: { modelId: "opus", permissionMode: "auto" } });
    expect(sessionOrder).toHaveLength(count + 1);
    expect(draft.topic).toBeUndefined();
    expect(isSuperAgent(useApp.getState(), selectedId!)).toBe(false);
  });

  it("新话题和跨项目新对话仅发送一次产物引用，不混入会话 ID", async () => {
    await setPluginEnabled("local", "workbench", true);
    const resource = { pluginId: "workbench", kind: "artifact", id: "page-0", title: "首页" };
    for (const topic of [true, false]) {
      if (topic) newTopic(main());
      else { newDraft(); setDraft({ projectId: "p-site", runtimeId: "rt-codex" }); }
      const key = inputKey(useApp.getState());
      setInput(key, { text: "更新 @首页", mentions: [{ id: resource.id, title: resource.title, resource: "artifact" }] });
      const received = connections.get("local")!.demo!.received;
      const start = received.length;
      await sendInput(key);
      const id = useApp.getState().selectedId!;
      const messages = () => useApp.getState().sessions[id]?.items.filter(item => item.type === "userMessage");
      await until(() => !!messages()?.length);
      expect(messages()).toMatchObject([{ resourceReferences: [resource] }]);
      expect(messages()![0]).not.toHaveProperty("references");
      const sent = received.slice(start).flatMap(m => m.type === "Request" && (m.command.type === "OpenTopic" || m.command.type === "SendTurn") ? [m.command] : []);
      expect(sent).toMatchObject(topic
        ? [{ type: "OpenTopic" }, { type: "SendTurn", resourceReferences: [resource] }]
        : [{ type: "SendTurn", resourceReferences: [resource] }]);
      expect(sent.some(command => command.type === "OpenTopic" && command.message !== undefined)).toBe(false);
    }
    await setPluginEnabled("local", "workbench", false);
  });

  it("新话题和新任务的第一句都带上 @ 的搭档", async () => {
    const partner = { id: "pt-review", name: "代码审查" };
    for (const open of [() => newTopic(main()), () => { newDraft(); setDraft({ projectId: "p-site", runtimeId: "rt-codex" }); }]) {
      open();
      const key = inputKey(useApp.getState());
      setInput(key, { text: "让 @代码审查 看看", mentions: [{ id: partner.id, title: partner.name, partner: true }] });
      await sendInput(key);
      const id = useApp.getState().selectedId!;
      const first = () => useApp.getState().sessions[id]?.items.find((item) => item.type === "userMessage");
      await until(() => !!first());
      expect(first()).toMatchObject({ text: "让 @代码审查 看看", partners: [partner] });
    }
  });

  it("第一句带着附件和引用发出", async () => {
    const { client } = connections.get("local")!;
    const [reference] = useApp.getState().sessionOrder;
    const attachment = { id: crypto.randomUUID(), name: "草图.txt", mimeType: "text/plain", size: 2 };
    await client.request({ type: "UploadAttachment", attachmentId: attachment.id, name: attachment.name, size: attachment.size, offset: 0, data: "aGk=" });
    newTopic(main());
    const key = inputKey(useApp.getState());
    setInput(key, { text: "照着这张图聊", mentions: [{ id: reference!, title: "参考" }], attachments: [attachment] });
    await sendInput(key);
    const id = useApp.getState().selectedId!;
    const first = () => useApp.getState().sessions[id]?.items.find((item) => item.type === "userMessage");
    await until(() => !!first());
    expect(first()).toMatchObject({ text: "照着这张图聊", references: [reference], attachments: [{ id: attachment.id }] });
    expect(useApp.getState().hosts.local.inputs[key]).toBeUndefined();
  });

  it("话题已建好、首句被拒时，内容回到话题的输入框", async () => {
    newTopic(main());
    const key = inputKey(useApp.getState());
    const input = { text: "先聊聊图标", mentions: [{ id: main(), title: "Domo：官网改版" }], attachments: [{ id: crypto.randomUUID(), name: "图标.png", mimeType: "image/png", size: 1 }] };
    setInput(key, input);
    await sendInput(key);
    const id = useApp.getState().selectedId!;
    expect(useApp.getState().sessions[id]?.session?.topicOf).toBe(main());
    await until(() => !!useApp.getState().hosts.local.inputs[id]);
    const { inputs, outbox } = useApp.getState().hosts.local;
    expect(inputs[id]).toEqual(input);
    expect(inputs[key]).toBeUndefined();
    expect(outbox[id]).toBeUndefined();
    expect(useApp.getState().sessions[id]?.sending).toBe(false);
  });

  it("交回的话题已归档、不在本地时，仍能从主对话打开并定位到那次交回", async () => {
    const { demo } = connections.get("local")!;
    const { id: topicSessionId } = [...demo!.sessions.values()].find(({ session }) => session.title === "栏目命名")!.session;
    // 已归档的话题重启后不在本地，前面的用例读归档列表时会带进来。
    useApp.setState(({ sessions }) => ({ sessions: Object.fromEntries(Object.entries(sessions).filter(([id]) => id !== topicSessionId)) }));
    const result = demo!.submitTopic(topicSessionId, "naming", { conclusion: "栏目名用中文。", noEvidenceReason: "沿用正文" });
    openTopicResult(main(), result);
    const target = { topicSessionId, revision: result.revision };
    expect(useApp.getState()).toMatchObject({ selectedId: topicSessionId, reveal: { sessionId: topicSessionId } });
    const { find } = useApp.getState().reveal!;
    await until(() => !!useApp.getState().sessions[topicSessionId]?.items.some((item) => find(item) && isResult(item, target.topicSessionId, target.revision)));
  });

  it("提议的一项开始失败时原因留在这一项上，重试成功后清掉；其他项照常开始", async () => {
    const start = (id: string) => startProposal(main(), "proposal-site", id);
    const at = (id: string) => useProposals.getState()[proposalKey("proposal-site", id)];
    selectSession(main());
    await Promise.all(["pricing", "legacy", "launch"].map(start));
    expect(at("legacy")).toMatchObject({ starting: false, error: "Claude 没有启动成功" });
    const proposal = () => useApp.getState().sessions[main()]!.items.find((item) => item.type === "topicProposal")!;
    const started = () => { const item = proposal(); return item.type === "topicProposal" ? item.topics.map(({ topicSessionId }) => !!topicSessionId) : []; };
    await until(() => started().filter(Boolean).length === 2);
    expect(started()).toEqual([true, false, true]);
    await start("legacy");
    await until(() => started().every(Boolean));
    expect(at("legacy")!.error).toBeUndefined();
    const open = vi.spyOn(connections.get("local")!.demo!, "openTopic");
    const retry = () => startProposal(main(), "proposal-site", "legacy", true);
    await Promise.all([retry(), retry()]);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      proposal: { itemId: "proposal-site", topicId: "legacy", retryFirstMessage: true },
    }));
    expect(useApp.getState().selectedId).toBe(main());
  });
});
