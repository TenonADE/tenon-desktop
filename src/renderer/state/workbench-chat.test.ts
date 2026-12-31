import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { moveDraft } from "../components/composer/place";
import { inputKey, newDraft, retryClients, sendInput, setDraft, setPluginEnabled, startClients, stopClients, todoPageDraft, workbenchDraft } from "./actions";
import * as scenario from "../lib/mock/scenario";
import { connections } from "./connections";
import { hasInput, inputHost, setInput } from "./outbox";
import { currentPlace, usePanels } from "./panels";
import { createHost, useApp } from "./store";
import { artifactChatPlace, recentTodoChat, resultRows, undoResult, updateTodo } from "./workbench";

const state = useApp.getState;
const local = () => state().hosts.local;
const daemon = () => connections.get("local")!.demo!;
const key = () => inputKey(state());
const current = () => state().sessions[key()]!;
const todo = (id: string) => local().todos!.find(item => item.id === id)!;
const note = (id: string) => local().artifacts!.find(item => item.id === id)!;
const ready = () => vi.waitUntil(() => current()?.stream === "live" && !local().outbox[key()] && !current().sending);
const assistant = () => setDraft({ runtimeId: "rt-codex", remote: undefined });

beforeAll(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => storage.get(name) ?? null,
    setItem: (name: string, value: string) => storage.set(name, value),
  });
  startClients(true);
  await vi.waitUntil(() => Object.values(state().hosts).every(h => h.pluginsLoaded && h.projectsLoaded && h.catalog === "current"));
  await setPluginEnabled("local", "workbench", true);
  await vi.waitUntil(() => local().todoStatus === "ready" && local().artifactStatus === "ready");
});
afterAll(() => { stopClients(); vi.unstubAllGlobals(); });

it("聊产物优先用筛选项目，再用所属项目，未归属时不猜", () => {
  const article = note("long");
  expect(artifactChatPlace("local", article, { hostId: "local", projectId: "p-site" }).projectId).toBe("p-site");
  expect(artifactChatPlace("local", article).projectId).toBe("p-tenon");
  expect(artifactChatPlace("local", note("startup")).projectId).toBeUndefined();
});

it("全局待办空文可发，换电脑保留原卡片；换回选项目开始，勾掉后撤销", async () => {
  setInput("$draft", { text: "原来的草稿", mentions: [] });
  const original = local().inputs.$draft;
  const item = todo("todo-1");
  workbenchDraft("local", null, "todo", item);
  assistant();
  expect(state().draft.projectId).toBeNull();
  const input = local().inputs[key()]!;
  expect(hasInput(input)).toBe(true);
  expect(hasInput({ text: "", mentions: [{ id: item.id, title: item.title, resource: "todo" }] })).toBe(false);
  expect(createHost(local()).inputs[key()]?.mentions).toEqual(input.mentions);
  moveDraft(Object.keys(state().hosts).find(id => id !== "local")!);
  expect(inputHost(state(), key())?.inputs[key()]).toEqual(input);
  moveDraft("local");
  assistant();
  setDraft({ projectId: "p-site" });
  await sendInput(key());
  await ready();
  expect(current().items.find(i => i.type === "userMessage")).toMatchObject({ text: "", resourceReferences: [
    { pluginId: "workbench", kind: "todo", id: item.id, title: item.title, start: true },
  ] });
  expect(local().inputs.$draft).toEqual(original);
  expect(todo(item.id)).toMatchObject({ status: "inProgress", projectId: "p-site" });
  expect(recentTodoChat(todo(item.id))).toMatchObject({ sessionId: key(), deviceId: local().deviceId });
  setInput(key(), { text: "勾掉", mentions: [] });
  await sendInput(key());
  await ready();
  const done = current().items.find(i => i.type === "todoCompleted")!;
  expect(done.previousStatus).toBe("inProgress");
  expect(todo(item.id).status).toBe("completed");
  await undoResult(key(), done);
  expect(todo(item.id).status).toBe("inProgress");
  expect(resultRows(local(), done)[0]).toMatchObject({ status: "inProgress", canUndo: false });
  await updateTodo("local", item.id, { status: "completed" });
  await undoResult(key(), done);
  expect(todo(item.id).status).toBe("completed");
});

it("聊笔记必须有文字，发送后文章保留；撤销仅删除本批未被修改的条目", async () => {
  const article = note("release");
  workbenchDraft("local", null, "artifact", article);
  const place = currentPlace().key;
  setDraft({ projectId: "p-site" });
  expect(currentPlace().key).toBe(place);
  expect(usePanels.getState().places[place]?.tabs).toMatchObject([{ artifactId: article.id }]);
  assistant();
  const input = local().inputs[key()]!;
  expect(hasInput(input)).toBe(false);
  await sendInput(key());
  expect(state().selectedId).toBeNull();
  setInput(key(), { ...input, text: "把这篇笔记整理成待办。" });
  await sendInput(key());
  await ready();
  expect(current().items.find(i => i.type === "userMessage")).toMatchObject({
    resourceReferences: [{ kind: "artifact", id: article.id, card: true }],
  });
  expect(usePanels.getState().places[key()]?.tabs).toMatchObject([{ artifactId: article.id }]);
  expect(note(article.id).projectId).toBe(article.projectId);
  expect(note(article.id).sessions[0]?.sessionId).toBe(key());
  const batch = current().items.find(i => i.type === "todosCreated")!;
  const [a, b] = batch.todos;
  expect(todo(a.todoId).artifact?.id).toBe(article.id);
  await updateTodo("local", b!.todoId, { status: "inProgress" });
  expect(resultRows(local(), batch).map(r => r.canUndo)).toEqual([true, false]);
  await undoResult(key(), batch);
  expect(todo(a.todoId)).toBeUndefined();
  expect(todo(b!.todoId).status).toBe("inProgress");
  expect(todo("todo-2")).toBeDefined();
  setInput(key(), { text: "把文章存成笔记", mentions: [] });
  await sendInput(key());
  await ready();
  const saved = current().items.find(i => i.type === "artifact")!;
  expect(note(saved.artifactId).url).toBe("https://example.com/startup");
  expect(note(article.id)).toBeDefined();
});

it("建好对话后首句被拒，带 start 的空文退回本对话，可以补发", async () => {
  const item = todo("todo-3");
  workbenchDraft("local", null, "todo", item);
  assistant();
  daemon().todos.delete(item.id);
  await sendInput(key());
  await vi.waitUntil(() => !!local().inputs[key()] && !!state().selectedId);
  expect(local().inputs[key()]?.mentions).toMatchObject([{ id: item.id, resource: "todo", card: true }]);
  daemon().setTodo(item.id, item);
  await sendInput(key());
  await ready();
  expect(todo(item.id).status).toBe("inProgress");
  expect(current().items.filter(i => i.type === "userMessage")).toHaveLength(1);
});

it.each([false, true])("首句送达但确认前断线，按原请求 ID 重发只开始一次，重启客户端 %s", async restart => {
  const item = todo(restart ? "todo-5" : "todo-2");
  workbenchDraft("local", item.projectId!, "todo", item);
  assistant();
  const d = daemon();
  const original = d.setTodo.bind(d);
  const spy = vi.spyOn(d, "setTodo").mockImplementationOnce((id, value) => {
    original(id, value);
    d.setOnline(false);
  });
  await sendInput(key());
  await vi.waitUntil(() => local().connection.status !== "open");
  const { outbox } = createHost(local());
  expect(outbox[key()]?.items[0]?.sent).toMatchObject({ type: "SendTurn", resourceReferences: [{ start: true, id: item.id }] });
  const id = key();
  if (restart) {
    const hosts = [...connections].map(([hostId, connection]) => ({ id: hostId, name: state().hosts[hostId]!.name, daemon: connection.demo! }));
    stopClients();
    d.setOnline(true);
    const factory = vi.spyOn(scenario, "createDemoHosts").mockReturnValueOnce(hosts);
    startClients(true);
    factory.mockRestore();
  } else {
    d.setOnline(true);
    retryClients();
  }
  await vi.waitUntil(() => !local().outbox[id] && local().todoStatus === "ready" && state().sessions[id]?.stream === "live");
  const requests = d.received.filter(m => m.type === "Request" && m.requestId === outbox[id]!.items[0]!.id);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

it("插话和排队带普通引用，不启动待办、不改它的项目", async () => {
  newDraft({ hostId: "local", projectId: "p-site" });
  assistant();
  setInput(key(), { text: "继续", mentions: [] });
  await sendInput(key());
  await vi.waitUntil(() => current()?.activeTurnId && current().stream === "live");
  const item = todo("todo-4");
  const mentions = [{ id: item.id, title: item.title, resource: "todo" as const }];
  setInput(key(), { text: "看看 @" + item.title, mentions });
  await sendInput(key());
  setInput(key(), { text: "再看看 @" + item.title, mentions });
  await sendInput(key(), true);
  const requests = () => daemon().received.flatMap(m => m.type === "Request" && (m.command.type === "SteerTurn" || m.command.type === "SendTurn")
    && m.command.sessionId === key() && m.command.resourceReferences ? [m.command] : []);
  expect(requests()[0]?.type).toBe("SteerTurn");
  daemon().endTurn(key(), current().activeTurnId!, "completed");
  await vi.waitUntil(() => requests().length === 2);
  expect(requests()[1]?.type).toBe("SendTurn");
  for (const request of requests()) expect(request.resourceReferences).toEqual([{ id: item.id, title: item.title, kind: "todo", pluginId: "workbench" }]);
  expect(todo(item.id)).toMatchObject({ status: "pending", projectId: item.projectId });
});

it("待办做成页面预填普通引用，发送前不执行，发送后不改变待办状态", async () => {
  const item = todo("todo-6");
  const before = daemon().artifacts.size;
  todoPageDraft("local", item);
  assistant();
  const input = local().inputs[key()]!;
  expect(input.text).toContain("@" + item.title);
  expect(input.mentions).toMatchObject([{ resource: "todo", id: item.id, start: 0 }]);
  expect(input.mentions[0]).not.toHaveProperty("card");
  expect(daemon().artifacts.size).toBe(before);
  await sendInput(key());
  await ready();
  const message = current().items.find(i => i.type === "userMessage")!;
  expect(message.resourceReferences).toEqual([{ pluginId: "workbench", kind: "todo", id: item.id, title: item.title }]);
  expect(todo(item.id).status).toBe(item.status);
  expect(daemon().artifacts.size).toBe(before + 1);
});

it("同一产物的两种转换和聊天草稿互不混用，重开转换保留改写的要求", () => {
  const article = note("long");
  workbenchDraft("local", null, "artifact", article, "todos");
  const extract = key();
  setInput(extract, { ...local().inputs[extract]!, text: "只列三条待办" });
  workbenchDraft("local", null, "artifact", article, "page");
  expect(key()).not.toBe(extract);
  expect(local().inputs[key()]!.text).toBe(t("artifacts.pagePrompt"));
  workbenchDraft("local", null, "artifact", article);
  expect(local().inputs[key()]!.text).toBe("");
  setInput(key(), { ...local().inputs[key()]!, text: "聊聊第一段" });
  workbenchDraft("local", null, "artifact", article, "todos");
  expect(key()).toBe(extract);
  expect(local().inputs[key()]!.text).toBe("只列三条待办");
  workbenchDraft("local", null, "artifact", article);
  expect(local().inputs[key()]!.text).toBe("聊聊第一段");
});
