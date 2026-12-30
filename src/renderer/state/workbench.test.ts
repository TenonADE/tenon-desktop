import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { removeHost, retryClients, setMockOnline, setPluginEnabled, startClients, stopClients } from "./actions";
import { readChunks } from "../lib/artifact-host";
import { fetchPreview } from "./note-fetch";
import { connections } from "./connections";
import { useApp } from "./store";
import {
  addNote, applyNoteUpdate, lastNotePlace, loadNotes, noteLinkPatch, queuedId,
  addTodo, applyTodoUpdate, changeDestination, deliver, discardQueued, lastTodoPlace, loadTodos, projectKey, restoreWorkbench,
  setTodoView, todoText, todosOnline, updateTodo, useWorkbench, workbenchProjects,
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
  await vi.waitFor(() => expect(todosOnline(local())).toBeFalsy());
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

it("笔记分页合并推送，后页旧值不能覆盖改名或复活删除项", async () => {
  const daemon = connection().demo!;
  const list = local().notes!;
  expect(list).toHaveLength(daemon.notes.size);
  expect(daemon.received.some(m => m.type === "Request" && m.command.type === "ListNotes" && m.command.cursor === "3")).toBe(true);
  const last = list.at(-1)!;
  const loading = loadNotes("local");
  applyNoteUpdate("local", { type: "NoteUpdated", noteId: last.id, note: { ...last, title: "新标题" } });
  applyNoteUpdate("local", { type: "NoteUpdated", noteId: list[0]!.id });
  await loading;
  expect(local().notes?.find(n => n.id === last.id)?.title).toBe("新标题");
  expect(local().notes?.some(n => n.id === list[0]!.id)).toBe(false);
  await loadNotes("local");
  expect(local().notes).toEqual(list);
});

it("已经排进微任务的旧预览和失败，在换网址或关闭后都不再调用回调", async () => {
  const spy = vi.spyOn(connection().client, "request");
  const receive = vi.fn<Parameters<typeof fetchPreview>[4]>();
  try {
    const old = new AbortController();
    spy.mockResolvedValueOnce({ type: "NotePreview", title: "旧", draftId: "1", imageCount: 0, method: "local" });
    const first = fetchPreview("local", "https://example.com/1", undefined, old.signal, receive);
    old.abort();
    const closed = new AbortController();
    spy.mockRejectedValueOnce(new Error("迟到"));
    const second = fetchPreview("local", "https://example.com/2", undefined, closed.signal, receive);
    closed.abort();
    spy.mockResolvedValueOnce({ type: "NotePreview", title: "新", draftId: "3", imageCount: 0, method: "firecrawl" });
    await Promise.all([first, second, fetchPreview("local", "https://example.com/3", "firecrawl", new AbortController().signal, receive)]);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({ title: "新" }));
  } finally {
    spy.mockRestore();
  }
});

it("自写笔记和纯网址离线保存，重启后按原 ID 补发一次，和待办分开记项目", async () => {
  const daemon = connection().demo!;
  const place = { hostId: "local", project: { deviceId: "dev-local", projectId: "p-tenon", name: "tenon" } };
  const before = local().notes;
  setMockOnline("local", false);
  await vi.waitFor(() => expect(todosOnline(local())).toBeFalsy());
  expect(local().notes).toEqual(before);
  addNote({ hostId: "local" }, { url: "https://example.com" });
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
    expect(daemon.received.filter(m => m.type === "Request" && m.command.type === "SaveNote" && m.command.noteId === id)).toHaveLength(1);
    expect(local().notes?.filter(n => n.id === id)).toHaveLength(1);
  }
  expect(daemon.notes.get(ids[0]!)).toMatchObject({ kind: "url", markdown: "" });
  expect(daemon.notes.get(ids[1]!)).toMatchObject({ title: "离线标题", projects: [place.project] });
});

it("预览不入库，存成笔记替换待办链接，草稿和笔记图片都走分段读，重发不覆盖修改", async () => {
  const { client, demo } = connection();
  const url = "https://example.com/startup";
  const count = demo!.notes.size;
  const preview = await client.request({ type: "FetchNote", url });
  expect(demo!.notes.size).toBe(count);
  const read = (id: { noteId: string } | { draftId: string }) =>
    readChunks("local", { type: "ReadArtifactFile", source: "note", ...id, path: preview.coverPath! }, new AbortController().signal);
  const image = await read({ draftId: preview.draftId });
  expect(image.mimeType).toBe("image/jpeg");
  const todo = demo!.todos.get("todo-6")!;
  addNote({ hostId: "local" }, { draftId: preview.draftId }, { todoId: todo.id, text: url });
  const { command } = saved().queue[0]!;
  if (command.type !== "SaveNote") throw new Error(command.type);
  const { noteId } = command;
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  expect(await read({ noteId })).toEqual(image);
  expect(demo!.todos.get(todo.id)).toMatchObject({ title: todo.title, description: "参考，先测首屏。", note: { id: noteId, title: preview.title } });
  expect(noteLinkPatch({ ...todo, title: url, description: url }, url, { id: noteId, title: preview.title }))
    .toEqual({ title: preview.title, description: null, noteId });
  expect(noteLinkPatch({ ...todo, title: url + "-extra", description: "其他 " + url }, url, { id: noteId, title: preview.title }))
    .toEqual({ description: "其他", noteId });
  const remote = Object.values(useApp.getState().hosts).find(h => h.id !== "local")!;
  const project = remote.projects.find(p => p.id === "p-tenon")!;
  const projects = [{ deviceId: project.deviceId, projectId: project.id, name: project.name }];
  await client.request({ type: "UpdateNote", noteId, projects });
  expect(local().notes?.find(n => n.id === noteId)?.projects).toEqual(projects);
  expect(remote.deviceId).toBe(project.deviceId);
  await client.request({ type: "UpdateNote", noteId, title: "新标题", markdown: "新正文", projects: [] });
  expect(local().notes?.find(n => n.id === noteId)?.projects).toEqual([]);
  expect((await client.request(command)).note.title).toBe("新标题");
  expect((await client.request({ type: "GetNote", noteId })).note.markdown).toBe("新正文");
  await client.request({ type: "DeleteNote", noteId });
  expect(local().notes?.some(n => n.id === noteId)).toBe(false);
  expect(demo!.todos.get(todo.id)?.note).toBeUndefined();
});

it("四种抓取失败分别返回协议错误码，换方式可抓无图正文", async () => {
  const { client } = connection();
  await Promise.all(Object.entries({ members: "NoteLoginRequired", empty: "NoteNoContent", unreachable: "NoteUnreachable",
    firecrawl: "FirecrawlNotConfigured" }).map(([path, code]) =>
    expect(client.request({ type: "FetchNote", url: "https://example.com/" + path })).rejects.toMatchObject({ error: { code } })));
  const result = await client.request({ type: "FetchNote", url: "https://example.com/plain", method: "firecrawl" });
  expect(result).toMatchObject({ method: "firecrawl", imageCount: 0 });
  expect(result.coverPath).toBeUndefined();
  const recovered = await client.request({ type: "FetchNote", url: "https://example.com/empty", method: "firecrawl" });
  expect(recovered.method).toBe("firecrawl");
});

it("移除电脑后保留未送达项，可删除或改投另一台的全局", async () => {
  const remote = Object.values(useApp.getState().hosts).find(h => h.id !== "local")!;
  await setPluginEnabled(remote.id, "workbench", true);
  setMockOnline(remote.id, false);
  await vi.waitFor(() => expect(todosOnline(useApp.getState().hosts[remote.id])).toBeFalsy());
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
