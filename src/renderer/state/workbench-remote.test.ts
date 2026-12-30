import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { moveDraft } from "../components/composer/place";
import { mentionHosts } from "../components/session-mentions";
import { inputKey, newDraft, openWorkbenchChat, referenceProblem, resumeQueue, retryClients, sendInput, setDraft, setPluginEnabled, startClients, stopClients, workbenchDraft } from "./actions";
import { connections } from "./connections";
import { inputHost, setInput, type Input } from "./outbox";
import { currentPlace, openSnapshot, usePanels } from "./panels";
import { createHost, useApp } from "./store";
import { changeTodoProject, moveProblem, noteChatPlace, recentTodoChat, resultHost, resultRows, sameProject, undoResult } from "./workbench";

const state = useApp.getState;
const local = () => state().hosts.local;
const remote = () => Object.values(state().hosts).find(h => h.id !== "local")!;
const a = () => connections.get("local")!.demo!;
const b = () => connections.get(remote().id)!.demo!;
const grants = () => a().received.filter(m => m.type === "Request" && m.command.type === "GrantResource");
const key = () => inputKey(state());
const current = () => state().sessions[key()]!;
const ready = () => vi.waitUntil(() => current()?.stream === "live" && !remote().outbox[key()] && !current().sending);
const todo = (id: string) => local().todos!.find(item => item.id === id)!;
const note = () => local().notes!.find(item => item.id === "record")!;
const draft = () => inputHost(state(), key())!.inputs[key()]!;
function onRemote() {
  moveDraft(remote().id);
  setDraft({ projectId: "p-tenon", runtimeId: "rt-codex", remote: undefined });
}

beforeAll(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => storage.get(name) ?? null,
    setItem: (name: string, value: string) => storage.set(name, value),
  });
  startClients(true);
  await vi.waitUntil(() => Object.values(state().hosts).every(h => h.pluginsLoaded && h.projectsLoaded && h.catalog === "current"));
  await setPluginEnabled("local", "workbench", true);
  await vi.waitUntil(() => local().todoStatus === "ready" && local().noteStatus === "ready");
});
afterAll(() => { stopClients(); vi.unstubAllGlobals(); });

it("对话电脑未开工作台也能选其他电脑，没勾选、离线的不列出", async () => {
  const shown = ["local", remote().id];
  expect(mentionHosts(state(), remote().id, shown)).toEqual([local()]);
  expect(mentionHosts(state(), remote().id, [remote().id])).toEqual([]);
  await setPluginEnabled(remote().id, "workbench", true);
  await vi.waitUntil(() => remote().todoStatus === "ready");
  expect(mentionHosts(state(), remote().id, shown)).toEqual([remote(), local()]);
  const offline = { ...local(), connection: { status: "connecting" as const } };
  expect(mentionHosts({ ...state(), hosts: { ...state().hosts, local: offline } }, remote().id, shown)).toEqual([remote()]);
  await setPluginEnabled(remote().id, "workbench", false);
});

it("带着待办换电脑时只选同一个仓库的项目，没有就选无项目", () => {
  const project = (id: string, repositoryKey?: string) => ({ ...local().projects[0]!, id, path: "/" + id,
    repository: { id, root: "/" + id, worktree: false, repositoryKey } });
  const from = { ...local(), projects: [project("web", "github.com/t/web"), project("solo")] };
  const to = { ...remote(), projects: [project("other", "github.com/t/other"), project("copy", "github.com/t/web")] };
  expect(sameProject(from, "web", to)).toBe("copy");
  expect(sameProject(from, "solo", to)).toBeNull();
  expect(sameProject(from, null, to)).toBeNull();
});

it("换电脑保留工作台引用，去掉会话引用，提前提示未连接、版本旧、关闭和删除", () => {
  newDraft({ hostId: "local", projectId: null });
  const item = todo("todo-1");
  setInput(key(), { text: "看看", mentions: [{ resource: "todo", id: item.id, title: item.title }, { id: "chat", title: "聊天" }] });
  onRemote();
  expect(draft().mentions).toEqual([{ deviceId: local().deviceId, resource: "todo", id: item.id, title: item.title }]);
  const problem = (owner: ReturnType<typeof local>) => referenceProblem({ ...state(), hosts: { ...state().hosts, local: owner } }, key(), draft());
  expect(problem(local())).toBeUndefined();
  expect(problem({ ...local(), connection: { status: "connecting" } })).toContain(local().name);
  expect(problem({ ...local(), features: { ...local().features, resourceAccess: false } })).toContain("Tenon");
  expect(problem({ ...local(), plugins: [] })).toContain(local().name);
  expect(problem({ ...local(), todos: [] })).toContain(item.title);
  expect(grants()).toHaveLength(0);
  setInput(key(), { text: "", mentions: [] });
});

it("未互连时保留新对话草稿，全局待办跨机开始、回到对话、读取最新状态和撤销", async () => {
  const item = todo("todo-1");
  workbenchDraft("local", null, "todo", item);
  onRemote();
  const before = draft();
  const count = b().sessions.size;
  a().resourcePeers.delete(remote().deviceId!);
  await sendInput(key());
  expect(draft()).toEqual(before);
  expect(b().sessions.size).toBe(count);
  a().resourcePeers.set(remote().deviceId!, b());
  await sendInput(key());
  await ready();
  expect(current().items.find(i => i.type === "userMessage")).toMatchObject({ text: "", resourceReferences: [
    { kind: "todo", start: true, id: item.id, source: { deviceId: local().deviceId, name: local().name, grant: JSON.stringify([remote().deviceId, "todo", item.id]) } },
  ] });
  expect(todo(item.id).projectId).toBeUndefined();
  expect(b().todos.has(item.id)).toBe(false);
  const chat = recentTodoChat(todo(item.id))!;
  expect(chat).toMatchObject({ sessionId: key(), deviceId: remote().deviceId });
  newDraft({ hostId: "local" });
  openWorkbenchChat(chat);
  expect(current().hostId).toBe(remote().id);
  setInput(key(), { text: "勾掉", mentions: [] });
  await sendInput(key());
  await ready();
  const done = current().items.find(i => i.type === "todoCompleted")!;
  expect(done.todo.deviceId).toBe(local().deviceId);
  expect(resultHost(state(), remote().id, done)).toBe(local());
  expect(resultRows(local(), done)[0]?.canUndo).toBe(true);
  expect(resultRows(undefined, done)[0]).toMatchObject({ canOpen: false, canUndo: false, title: item.title });
  await undoResult(key(), done);
  expect(todo(item.id).status).toBe("inProgress");
});

it("跨机聊笔记，面板跟随切换，关联对话所在项目，同 ID 产物不共用标签", async () => {
  workbenchDraft("local", null, "note", note(), "总结");
  onRemote();
  const tabs = () => usePanels.getState().places[currentPlace().key]?.tabs;
  expect(tabs()).toMatchObject([{ hostId: "local", noteId: note().id }]);
  await sendInput(key());
  await ready();
  expect(tabs()).toMatchObject([{ hostId: "local", noteId: note().id }]);
  expect(noteChatPlace("local", note(), state())).toEqual({ hostId: remote().id, projectId: "p-tenon" });
  openSnapshot(remote().id, "page", "B");
  openSnapshot("local", "page", "A", 2);
  expect(tabs()?.slice(-2)).toMatchObject([{ hostId: remote().id }, { hostId: "local", version: 2 }]);
});

it("排队时不申请，轮到后被对话电脑拒收，继续按原命令重发", async () => {
  newDraft({ hostId: remote().id, projectId: "p-tenon" });
  setDraft({ runtimeId: "rt-codex" });
  setInput(key(), { text: "等一下", mentions: [] });
  await sendInput(key());
  await vi.waitUntil(() => current()?.stream === "live" && current().activeTurnId);
  const input: Input = { text: "看产物", mentions: [{ resource: "artifact", id: "page-0", title: "首页", deviceId: local().deviceId }] };
  const count = grants().length;
  setInput(key(), input);
  await sendInput(key(), true);
  expect(grants()).toHaveLength(count);
  b().resourcePeers.delete(local().deviceId!);
  b().sessions.get(key())!.activeTurn!.abort.abort();
  b().endTurn(key(), current().activeTurnId!, "completed");
  await vi.waitUntil(() => remote().outbox[key()]?.paused);
  const queued = remote().outbox[key()]!.items[0]!;
  expect(queued).toMatchObject(input);
  expect(grants()).toHaveLength(count + 1);
  b().resourcePeers.set(local().deviceId!, a());
  resumeQueue(key());
  await vi.waitUntil(() => !remote().outbox[key()]);
  const requests = b().received.filter(m => m.type === "Request" && m.requestId === queued.id);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(grants()).toHaveLength(count + 1);
});

it("确认前断线恢复时不重复申请或执行", async () => {
  const item = todo("todo-3");
  workbenchDraft("local", null, "todo", item);
  onRemote();
  const count = grants().length;
  const set = a().setTodo.bind(a());
  const spy = vi.spyOn(a(), "setTodo").mockImplementationOnce((id, value) => {
    set(id, value);
    b().setOnline(false);
  });
  await sendInput(key());
  await vi.waitUntil(() => remote().connection.status !== "open");
  const sent = createHost(remote()).outbox[key()]!.items[0]!;
  expect(sent.sent?.resourceReferences?.[0]?.source?.deviceId).toBe(local().deviceId);
  b().setOnline(true);
  retryClients();
  await ready();
  const requests = b().received.filter(m => m.type === "Request" && m.requestId === sent.id);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(grants()).toHaveLength(count + 1);
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

it("跨机改项目保留笔记和记录，删除失败可以续做，同 ID 不同内容保留原件", async () => {
  await setPluginEnabled(remote().id, "workbench", true);
  await vi.waitUntil(() => remote().todoStatus === "ready");
  const item = todo("todo-2");
  const dest = { hostId: remote().id, projectId: "p-tenon" };
  expect(moveProblem(local(), { ...remote(), connection: { status: "connecting" } })).toBeTruthy();
  const fail = vi.spyOn(a(), "setTodo").mockImplementationOnce(() => { throw new Error("删除失败"); });
  await expect(changeTodoProject("local", item.id, dest)).rejects.toThrow(remote().name);
  fail.mockRestore();
  expect(todo(item.id)).toEqual(item);
  expect(b().todos.get(item.id)).toMatchObject({ ...item, note: { ...item.note, deviceId: local().deviceId } });
  await changeTodoProject("local", item.id, dest);
  expect(todo(item.id)).toBeUndefined();
  const other = todo("todo-5");
  b().setTodo(other.id, { ...other, title: "不同" });
  await expect(changeTodoProject("local", other.id, dest)).rejects.toThrow(/不同|differ/);
  expect(todo(other.id)).toEqual(other);
  expect(b().todos.get(other.id)?.title).toBe("不同");
});
