import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { removeHost, retryClients, setMockOnline, setPluginEnabled, startClients, stopClients } from "./actions";
import { connections } from "./connections";
import { useApp } from "./store";
import {
  addTodo, applyTodoUpdate, changeDestination, deliverTodo, discardQueuedTodo, lastTodoPlace, loadTodos, projectKey, restoreWorkbench,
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
  useWorkbench.setState(useWorkbench.getInitialState(), true);
  restoreWorkbench();
  expect(saved().view).toBe("quadrants");
  expect(lastTodoPlace([local()])).toEqual(place);
  expect(saved().queue[0]?.command.todoId).toBe(command.todoId);
  setMockOnline("local", true);
  retryClients();
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  await deliverTodo(command.todoId);
  expect(daemon.received.filter(m => m.type === "Request" && m.command.type === "CreateTodo" && m.command.todoId === command.todoId)).toHaveLength(1);
  await updateTodo("local", command.todoId, { title: "后来改的" });
  const replay = await connection().client.request(command);
  expect(replay.todo.title).toBe("后来改的");
  expect(local().todos?.filter(item => item.id === command.todoId)).toHaveLength(1);
  addTodo({ hostId: "local" }, "记到全局");
  expect(lastTodoPlace([local()])).toEqual({ hostId: "local" });
  expect(saved().queue[0]?.command.quadrant).toBeUndefined();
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
  discardQueuedTodo(first!.command.todoId);
  changeDestination(second!.command.todoId, local());
  await vi.waitFor(() => expect(saved().queue).toHaveLength(0));
  const moved = connection().demo!.todos.get(second!.command.todoId);
  expect(moved?.title).toBe("改投");
  expect(moved?.projectId).toBeUndefined();
});
