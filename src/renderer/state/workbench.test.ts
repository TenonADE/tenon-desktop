import { decodeCommand } from "@tenonade/protocol";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { removeHost, retryClients, setMockOnline, setPluginEnabled, startClients, stopClients } from "./actions";
import { readChunks } from "../lib/artifact-host";
import { fetchPreview } from "./note-fetch";
import { connections } from "./connections";
import { createHost, useApp } from "./store";
import {
  applyArtifactUpdate, loadArtifacts, addNote, lastNotePlace, artifactLinkPatch, setNoteEdit, setNewNote, queuedId,
  saveTodoNote, useDeliveries, addTodo, applyTodoUpdate, changeDestination, deliver, discardQueued, lastTodoPlace, loadTodos, projectKey, restoreWorkbench,
  setTodoView, todoText, workbenchOnline, updateTodo, useWorkbench, workbenchProjects,
} from "./workbench";

const local = () => useApp.getState().hosts.local;
const saved = useWorkbench.getState;
const connection = () => connections.get("local")!;

beforeAll(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  startClients(true);
  await vi.waitUntil(() => Object.values(useApp.getState().hosts).every(h => h.pluginsLoaded && h.projectsLoaded));
  await setPluginEnabled("local", "workbench", true);
  await vi.waitUntil(() => local().todoStatus === "ready");
});

afterAll(() => {
  stopClients();
  vi.unstubAllGlobals();
});

it("按首行或前 200 个码点留标题，保留后续换行，超出说明上限不截断记下", () => {
  const title = "😀".repeat(200);
  expect(todoText(title + "尾巴\n第二行")).toEqual({ title, description: "尾巴\n第二行" });
  expect(todoText("一\n二\n三")).toEqual({ title: "一", description: "二\n三" });
  expect(() => todoText(title + "字".repeat(4001))).toThrow(/4,?000/);
});

it("工作树和两台电脑的同仓项目合并，子目录和不同电脑的非仓库项目分开", () => {
  const projects = workbenchProjects(Object.values(useApp.getState().hosts));
  const p = local().projects.find(item => item.id === "p-tenon")!;
  const key = projectKey("local", p);
  expect(projects.get(key)).toHaveLength(2);
  expect(projectKey("local", { ...p, path: p.path + "/src" })).not.toBe(key);
  expect(projectKey("other", { ...p, repository: { ...p.repository!, id: "other-clone" } })).toBe(key);
  expect(projectKey("other", { ...p, repository: { ...p.repository!, repositoryKey: "other" } })).not.toBe(key);
  const plain = { ...p, repository: undefined };
  expect(projectKey("local", plain)).not.toBe(projectKey("other", plain));
});

it("分页中插入通知，后页旧值不能复活删除项或覆盖更新，重拉能清掉旧缓存", async () => {
  const daemon = connection().demo!;
  const initial = [...daemon.todos.values()];
  expect(local().todos).toHaveLength(initial.length);
  expect(daemon.received.some(m => m.type === "Request" && m.command.type === "ListTodos" && m.command.cursor === "5")).toBe(true);
  const last = initial.at(-1)!;
  const deleted = initial.at(-2)!;
  const loading = loadTodos("local");
  applyTodoUpdate("local", { type: "TodoUpdated", todoId: last.id, todo: { ...last, title: "新标题" } });
  applyTodoUpdate("local", { type: "TodoUpdated", todoId: deleted.id });
  await loading;
  expect(local().todos?.find(t => t.id === last.id)?.title).toBe("新标题");
  expect(local().todos?.some(t => t.id === deleted.id)).toBe(false);
  await loadTodos("local");
  expect(local().todos).toEqual(initial);
});

it("离线提交才记住电脑和项目，重启后同 ID 补发一次，重复提交保留已修改的内容", async () => {
  const daemon = connection().demo!;
  const place = { hostId: "local", projectId: "p-tenon" };
  expect(lastTodoPlace([local()])).toEqual({ hostId: "local" });
  setMockOnline("local", false);
  await vi.waitFor(() => expect(workbenchOnline(local())).toBeFalsy());
  expect(local().todos?.length).toBeGreaterThan(0);
  addTodo(place, "离线加入", "importantUrgent");
  setTodoView("quadrants");
  const { command } = saved().queue[0]!;
  if (command.type !== "CreateTodo") throw new Error(command.type);
  useWorkbench.setState(useWorkbench.getInitialState(), true);
  restoreWorkbench();
  expect(saved().view).toBe("quadrants");
  expect(lastTodoPlace([local()])).toEqual(place);
  expect(queuedId(saved().queue[0]!)).toBe(command.todoId);
  setMockOnline("local", true);
  retryClients();
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  await deliver(command.todoId);
  expect(daemon.received.filter(m => m.type === "Request" && m.command.type === "CreateTodo" && m.command.todoId === command.todoId)).toHaveLength(1);
  await updateTodo("local", command.todoId, { title: "后来改的" });
  const replay = await connection().client.request(command);
  expect(replay.todo.title).toBe("后来改的");
  expect(local().todos?.filter(item => item.id === command.todoId)).toHaveLength(1);
  addTodo({ hostId: "local" }, "记到全局");
  expect(lastTodoPlace([local()])).toEqual({ hostId: "local" });
  expect(saved().queue[0]?.command).toMatchObject({ quadrant: undefined });
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
});

it("修改象限和状态，清空项目、说明、截止日，完成后可撤销并删除", async () => {
  const { client } = connection();
  const id = "edit";
  const item = () => local().todos?.find(todo => todo.id === id);
  await client.request({ type: "CreateTodo", todoId: id, title: "标题", description: "说明", projectId: "p-tenon", dueDate: "2027-01-06" });
  await updateTodo("local", id, { quadrant: "notImportantUrgent", status: "inProgress" });
  expect(item()).toMatchObject({ quadrant: "notImportantUrgent", status: "inProgress", dueDate: "2027-01-06" });
  await updateTodo("local", id, { quadrant: null, status: "completed", projectId: null, description: null, dueDate: null });
  expect(item()?.completedAt).toBeTypeOf("number");
  for (const key of ["projectId", "description", "quadrant", "dueDate"] as const) expect(item()?.[key]).toBeUndefined();
  await updateTodo("local", id, { status: "pending" });
  expect(item()?.completedAt).toBeUndefined();
  await client.request({ type: "DeleteTodo", todoId: id });
  expect(item()).toBeUndefined();
});

it("产物分页合并推送，后页旧值不能覆盖改名或复活删除项", async () => {
  const daemon = connection().demo!;
  const list = local().artifacts!;
  expect(list).toHaveLength(daemon.artifacts.size);
  expect(daemon.received.some(m => m.type === "Request" && m.command.type === "ListArtifacts" && m.command.cursor === "3")).toBe(true);
  const last = list.at(-1)!;
  const loading = loadArtifacts("local");
  applyArtifactUpdate("local", { type: "ArtifactUpdated", artifactId: last.id, artifact: { ...last, title: "新标题" } });
  applyArtifactUpdate("local", { type: "ArtifactUpdated", artifactId: list[0]!.id });
  await loading;
  expect(local().artifacts?.find(n => n.id === last.id)?.title).toBe("新标题");
  expect(local().artifacts?.some(n => n.id === list[0]!.id)).toBe(false);
  await loadArtifacts("local");
  expect(local().artifacts).toEqual(list);
});

it("已经排进微任务的旧预览和失败，在换网址或关闭后都不再调用回调", async () => {
  const spy = vi.spyOn(connection().client, "request");
  const receive = vi.fn<Parameters<typeof fetchPreview>[4]>();
  try {
    const old = new AbortController();
    spy.mockResolvedValueOnce({ type: "NotePreview", title: "旧", markdown: "预览", method: "local" });
    const first = fetchPreview("local", "https://example.com/1", undefined, old.signal, receive);
    old.abort();
    const closed = new AbortController();
    spy.mockRejectedValueOnce(new Error("迟到"));
    const second = fetchPreview("local", "https://example.com/2", undefined, closed.signal, receive);
    closed.abort();
    spy.mockResolvedValueOnce({ type: "NotePreview", title: "新", markdown: "预览", method: "firecrawl" });
    await Promise.all([first, second, fetchPreview("local", "https://example.com/3", "firecrawl", new AbortController().signal, receive)]);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({ title: "新" }));
  } finally {
    spy.mockRestore();
  }
});

it("自写笔记和粘贴正文离线保存，重启后按原 ID 补发一次，和待办分开记项目", async () => {
  const daemon = connection().demo!;
  const place = { hostId: "local", projectId: "p-tenon" };
  const before = local().artifacts;
  setMockOnline("local", false);
  await vi.waitFor(() => expect(workbenchOnline(local())).toBeFalsy());
  expect(local().artifacts).toEqual(before);
  addNote({ hostId: "local" }, { url: "https://example.com", markdown: "正文" });
  addNote(place, { markdown: "离线标题\n正文" });
  const ids = saved().queue.map(queuedId);
  useWorkbench.setState(useWorkbench.getInitialState(), true);
  restoreWorkbench();
  expect(lastNotePlace([local()])).toEqual(place);
  expect(lastTodoPlace([local()])).toEqual({ hostId: "local" });
  expect(saved().queue.map(queuedId)).toEqual(ids);
  setMockOnline("local", true);
  retryClients();
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  await Promise.all(ids.map(deliver));
  for (const id of ids) {
    expect(daemon.received.filter(m => m.type === "Request" && m.command.type === "SaveNote" && m.command.artifactId === id)).toHaveLength(1);
    expect(local().artifacts?.filter(n => n.id === id)).toHaveLength(1);
  }
  expect(daemon.artifacts.get(ids[0]!)).toMatchObject({ kind: "note", url: "https://example.com" });
  expect(daemon.artifacts.get(ids[1]!)).toMatchObject({ title: "离线标题", projectId: place.projectId });
});

it("预览不入库，存成笔记替换待办链接，按版本分段读正文，重发不覆盖修改", async () => {
  const { client, demo } = connection();
  const url = "https://example.com/startup";
  const count = demo!.artifacts.size;
  const preview = await client.request({ type: "FetchNote", url });
  expect(demo!.artifacts.size).toBe(count);
  expect(preview.markdown).toContain("首屏");
  const todo = demo!.todos.get("todo-6")!;
  addNote({ hostId: "local" }, { title: preview.title, markdown: preview.markdown, url }, { todoId: todo.id, text: url });
  const { command } = saved().queue[0]!;
  if (command.type !== "SaveNote") throw new Error(command.type);
  const { artifactId } = command;
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  const read = async (artifactVersion: number) => new TextDecoder().decode((await readChunks("local",
    { type: "ReadArtifactFile", source: "artifact", artifactId, artifactVersion, path: "note.md" }, new AbortController().signal)).body);
  expect(await read(1)).toBe(preview.markdown);
  expect(demo!.todos.get(todo.id)).toMatchObject({ title: todo.title, description: "参考，先测首屏。", artifact: { id: artifactId, title: preview.title } });
  expect(artifactLinkPatch({ ...todo, title: url, description: url }, url, { id: artifactId, title: preview.title }))
    .toEqual({ title: preview.title, description: null, artifactId });
  expect(artifactLinkPatch({ ...todo, title: url + "-extra", description: "其他 " + url }, url, { id: artifactId, title: preview.title }))
    .toEqual({ description: "其他", artifactId });
  await client.request({ type: "UpdateArtifact", artifactId, projectId: "p-tenon" });
  expect(local().artifacts?.find(n => n.id === artifactId)?.projectId).toBe("p-tenon");
  const key = JSON.stringify(["local", artifactId]);
  const draft = { title: "草稿", markdown: "我的正文", expectedVersion: 1 };
  const original = { title: preview.title, markdown: preview.markdown };
  setNoteEdit(key, { ...draft, original });
  await client.request({ type: "UpdateArtifact", artifactId, title: "新标题", markdown: "新正文", expectedVersion: 1, projectId: null });
  expect((await client.request(command)).artifact.title).toBe("新标题");
  await expect(client.request({ type: "UpdateArtifact", artifactId, ...draft })).rejects.toMatchObject({ error: { code: "ArtifactChanged" } });
  restoreWorkbench();
  expect(saved().edits?.[key]).toEqual({ ...draft, original });
  expect((await client.request({ type: "GetArtifact", artifactId })).artifact.latestVersion).toBe(2);
  await client.request({ type: "UpdateArtifact", artifactId, ...draft, expectedVersion: 2 });
  setNoteEdit(key);
  expect(await read(3)).toBe("我的正文");
  expect(await read(2)).toBe("新正文");
  expect(await read(1)).toBe(preview.markdown);
  await client.request({ type: "DeleteArtifact", artifactId });
  expect(local().artifacts?.some(n => n.id === artifactId)).toBe(false);
  expect(demo!.todos.get(todo.id)?.artifact).toBeUndefined();
});

it("四种抓取失败分别返回协议错误码，换方式可抓无图正文", async () => {
  const { client } = connection();
  await Promise.all(Object.entries({ members: "NoteLoginRequired", empty: "NoteNoContent", unreachable: "NoteUnreachable",
    firecrawl: "FirecrawlNotConfigured" }).map(([path, code]) =>
    expect(client.request({ type: "FetchNote", url: "https://example.com/" + path })).rejects.toMatchObject({ error: { code } })));
  const result = await client.request({ type: "FetchNote", url: "https://example.com/plain", method: "firecrawl" });
  expect(result).toMatchObject({ method: "firecrawl", markdown: expect.any(String) });
  const recovered = await client.request({ type: "FetchNote", url: "https://example.com/empty", method: "firecrawl" });
  expect(recovered.method).toBe("firecrawl");
});

it("移除电脑后保留未送达项，可删除或改投另一台的全局", async () => {
  const remote = Object.values(useApp.getState().hosts).find(h => h.id !== "local")!;
  await setPluginEnabled(remote.id, "workbench", true);
  setMockOnline(remote.id, false);
  await vi.waitFor(() => expect(workbenchOnline(useApp.getState().hosts[remote.id])).toBeFalsy());
  for (const title of ["删除", "改投"]) addTodo({ hostId: remote.id, projectId: "p-tenon" }, title);
  const key = projectKey("local", local().projects.find(p => p.id === "p-tenon")!);
  expect(saved().projectHosts[key]).toBe(remote.id);
  expect(lastTodoPlace([local(), remote])).toEqual({ hostId: remote.id, projectId: "p-tenon" });
  await removeHost(remote.id);
  restoreWorkbench();
  const [first, second] = saved().queue;
  discardQueued(queuedId(first!));
  changeDestination(queuedId(second!), local());
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  const moved = connection().demo!.todos.get(queuedId(second!));
  expect(moved?.title).toBe("改投");
  expect(moved?.projectId).toBeUndefined();
});

it("新笔记和修改按电脑保留，恢复原文或确认放弃后不再恢复草稿", () => {
  const newNote = { place: { hostId: "local" }, text: "还在写" };
  setNewNote(newNote);
  const key = JSON.stringify(["local", "a"]);
  const original = { title: "标题", markdown: "原文" };
  const clean = { ...original, original, expectedVersion: 1 };
  setNoteEdit(key, clean);
  expect(saved().edits?.[key]).toBeUndefined();
  setNoteEdit(key, { ...clean, markdown: "新内容" });
  restoreWorkbench();
  expect(saved().newNote).toEqual(newNote);
  expect(saved().edits?.[key]?.markdown).toBe("新内容");
  expect(saved().edits?.[JSON.stringify(["other", "a"])]).toBeUndefined();
  setNoteEdit(key, clean);
  restoreWorkbench();
  expect(saved().edits?.[key]).toBeUndefined();
  setNoteEdit(key, { ...clean, title: "新标题" });
  setNoteEdit(key);
  setNewNote();
  restoreWorkbench();
  expect(saved().edits?.[key]).toBeUndefined();
  expect(saved().newNote).toBeUndefined();
});

it("待办存成笔记保留项目、说明和原件，重复点击或关联失败重试仍只有一份", async () => {
  const { client, demo } = connection();
  const { todo } = await client.request({ type: "CreateTodo", todoId: "convert", title: "写说明", description: "保留原文", projectId: "p-tenon" });
  const count = demo!.artifacts.size;
  const fail = vi.spyOn(demo!, "setTodo").mockImplementationOnce(() => { throw new Error("关联失败"); });
  saveTodoNote("local", todo.id);
  saveTodoNote("local", todo.id);
  const id = queuedId(saved().queue[0]!);
  await vi.waitUntil(() => !!useDeliveries.getState()[id]);
  fail.mockRestore();
  expect(demo!.artifacts.get(id)).toMatchObject({ title: todo.title, projectId: todo.projectId, kind: "note" });
  expect(new TextDecoder().decode(demo!.artifactFiles.get(id + "/1/note.md"))).toBe(todo.description);
  saveTodoNote("local", todo.id);
  await vi.waitUntil(() => !saved().queue.length);
  saveTodoNote("local", todo.id);
  expect(demo!.artifacts.size).toBe(count + 1);
  expect(demo!.todos.get(todo.id)).toMatchObject({ title: todo.title, description: todo.description, status: "pending", artifact: { id } });
});

it("恢复旧工作台和消息队列，保留正文、网址和待办，去掉失效的笔记引用", () => {
  const place = { hostId: "local", name: "本机", createdAt: 1 };
  const project = { deviceId: local().deviceId, projectId: "p-tenon", name: "tenon" };
  const todo = { ...place, command: { type: "CreateTodo", todoId: "t", title: "检查" } };
  const url = "https://example.com";
  const old = { type: "SaveNote", projects: [project] };
  localStorage.setItem("tenon:mock-workbench", JSON.stringify({ ...saved(), lastNote: { hostId: "local", project }, queue: [
    todo, { ...place, command: { ...old, noteId: "a", markdown: "原文", url } },
    { ...place, command: { ...old, noteId: "b", url, draftId: "gone" } },
    { ...place, command: { ...old, noteId: "c", draftId: "gone" } },
  ] }));
  restoreWorkbench();
  expect(lastNotePlace([local()]).hostId).toBe("local");
  expect(saved().queue.map(queuedId)).toEqual(["t", "a", "b"]);
  expect(saved().queue[0]).toEqual(todo);
  const commands = saved().queue.slice(1).map(item => decodeCommand(item.command));
  expect(commands).toMatchObject([
    { type: "SaveNote", artifactId: "a", markdown: "原文", url },
    { type: "SaveNote", artifactId: "b", markdown: url, url },
  ]);

  const note = { pluginId: "workbench", kind: "note", id: "n", title: "旧笔记" };
  const other = { pluginId: "workbench", kind: "artifact", id: "a", title: "页面" };
  const text = "看 @旧笔记 和 @页面";
  const page = { resource: "artifact", id: "a", title: "页面" };
  const input = { text, mentions: [{ resource: "note", id: "n", title: "旧笔记" }, page] };
  const sent = { type: "SendTurn", sessionId: "s", text };
  localStorage.setItem("tenon:inputs:old", JSON.stringify({ s: input }));
  localStorage.setItem("tenon:outbox:old", JSON.stringify({ s: { items: [
    { id: "1", ...input }, { id: "2", ...input, sent: { ...sent, resourceReferences: [note, other] } },
    { id: "3", text, mentions: [], sent: { ...sent, resourceReferences: [note] } },
  ] } }));
  const host = createHost({ id: "old", name: "旧电脑" });
  expect(host.inputs.s).toEqual({ text, mentions: [page] });
  const items = host.outbox.s!.items;
  expect(items[0]).toEqual({ id: "1", text, mentions: [page] });
  expect(items[1]?.mentions).toEqual([page]);
  expect(decodeCommand(items[1]?.sent)).toEqual({ ...sent, resourceReferences: [other] });
  expect(decodeCommand(items[2]?.sent)).toEqual(sent);
});
