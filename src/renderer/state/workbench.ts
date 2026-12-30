import type { CreateTodo, Project, TodoQuadrant, TodoSummary, TodoUpdated, UpdateTodo } from "@tenonade/protocol";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { t } from "../i18n";
import { pluginEnabled } from "../lib/plugins";
import { folderOf, repositoryFolder } from "../lib/sidebar-groups";
import { clientFor } from "./connections";
import { useShownHosts } from "./shell";
import { LOCAL_HOST, updateHost, useApp, type HostState } from "./store";

export function workbenchEnabled(host: HostState) {
  return host.relayTier !== "ordinary" && !host.connection.revoked &&
    host.plugins.some(p => p.manifest.id === "workbench" && p.builtin && pluginEnabled(p) && p.status !== "failed");
}

export function todosOnline(host?: HostState) {
  return host?.connection.status === "open" && !!host.pluginsLoaded && host.features.workbench && workbenchEnabled(host);
}

export interface TodoPlace { hostId: string; projectId?: string }
export interface QueuedTodo {
  hostId: string;
  name: string;
  createdAt: number;
  command: CreateTodo;
}

interface LocalWorkbench {
  view: "list" | "quadrants";
  last?: TodoPlace;
  projectHosts: Record<string, string>;
  enabled: string[];
  queue: QueuedTodo[];
}

export const useWorkbench = create<LocalWorkbench>(() => ({ view: "list", projectHosts: {}, enabled: [], queue: [] }));
const storageKey = () => useApp.getState().mock ? "tenon:mock-workbench" : "tenon:workbench";

export function restoreWorkbench() {
  const saved = localStorage.getItem(storageKey());
  useWorkbench.setState(saved ? JSON.parse(saved) : useWorkbench.getInitialState(), true);
}

// 落盘成功后才能清空输入框。待发送内容独立于连接，移除电脑也保留。
function save(change: Partial<LocalWorkbench>) {
  const next = { ...useWorkbench.getState(), ...change };
  localStorage.setItem(storageKey(), JSON.stringify(next));
  useWorkbench.setState(next, true);
}

export const setTodoView = (view: LocalWorkbench["view"]) => save({ view });

export function canAddTodo(host: HostState, enabled: string[]) {
  if (host.connection.revoked || host.relayTier === "ordinary") return false;
  if (host.connection.status === "open" && (!host.features.plugins || !host.features.workbench)) return false;
  return host.connection.status === "open" && host.pluginsLoaded ? todosOnline(host) : enabled.includes(host.id);
}

export function useWorkbenchHosts() {
  const shown = useShownHosts();
  const { enabled, queue } = useWorkbench();
  return useApp(useShallow(({ hosts }) => [
    ...shown.filter(id => {
      const host = hosts[id];
      if (!host) return false;
      return (host.features.artifacts && workbenchEnabled(host)) || canAddTodo(host, enabled) || queue.some(q => q.hostId === id);
    }),
    ...new Set(queue.filter(q => !hosts[q.hostId]).map(q => q.hostId)),
  ]));
}

export function projectKey(hostId: string, project: Project) {
  return project.repository ? JSON.stringify([project.repository.id, repositoryFolder(project)]) : JSON.stringify(["project", hostId, project.id]);
}

export function workbenchProjects(hosts: HostState[]) {
  const groups = new Map<string, { hostId: string; project: Project }[]>();
  for (const host of hosts) for (const project of host.projects) {
    if (project.kind === "scratch" || folderOf(host.projects, project) !== project) continue;
    const key = projectKey(host.id, project);
    const group = groups.get(key);
    if (group) group.push({ hostId: host.id, project });
    else groups.set(key, [{ hostId: host.id, project }]);
  }
  return groups;
}

export function lastTodoPlace(hosts: HostState[]): TodoPlace | undefined {
  const { last } = useWorkbench.getState();
  const host = hosts.find(h => h.id === last?.hostId) ?? hosts.find(h => h.id === LOCAL_HOST) ?? hosts[0];
  if (!host) return;
  if (last?.hostId === host.id && (!host.projectsLoaded || host.projects.some(p => p.id === last.projectId))) return last;
  return { hostId: host.id };
}

export function todoText(text: string) {
  const chars = Array.from(text.trim());
  const line = chars.indexOf("\n");
  const end = line >= 0 && line <= 200 ? line : 200;
  const description = chars.slice(line === end ? end + 1 : end).join("");
  if (Array.from(description).length > 4000) throw new Error(t("workbench.tooLong"));
  return { title: chars.slice(0, end).join(""), ...(description && { description }) };
}

export function addTodo(place: TodoPlace, text: string, quadrant?: TodoQuadrant) {
  const host = useApp.getState().hosts[place.hostId]!;
  const project = host.projects.find(p => p.id === place.projectId);
  const { queue, projectHosts } = useWorkbench.getState();
  const command: CreateTodo = { type: "CreateTodo", todoId: crypto.randomUUID(), ...todoText(text), projectId: place.projectId, quadrant };
  save({ last: place, projectHosts: project ? { ...projectHosts, [projectKey(host.id, project)]: host.id } : projectHosts,
    queue: [...queue, { hostId: host.id, name: host.name, createdAt: Date.now(), command }] });
  void deliverTodo(command.todoId);
}

// null 表示正在送达，失败保留原因供重试。重启后只恢复队列。
export const useDeliveries = create<Record<string, string | null>>(() => ({}));

export function discardQueuedTodo(todoId: string) {
  save({ queue: useWorkbench.getState().queue.filter(item => item.command.todoId !== todoId) });
  const deliveries = { ...useDeliveries.getState() };
  delete deliveries[todoId];
  useDeliveries.setState(deliveries, true);
}

export function changeDestination(todoId: string, host: HostState) {
  save({ queue: useWorkbench.getState().queue.map(item => item.command.todoId !== todoId ? item : {
    ...item, hostId: host.id, name: host.name, command: { ...item.command, projectId: undefined },
  }) });
  void deliverTodo(todoId);
}

export async function deliverTodo(todoId: string) {
  const item = useWorkbench.getState().queue.find(q => q.command.todoId === todoId);
  if (!item || !todosOnline(useApp.getState().hosts[item.hostId])) return;
  if (useDeliveries.getState()[todoId] === null) return;
  useDeliveries.setState({ [todoId]: null });
  try {
    await clientFor(item.hostId).request(item.command);
    if (useWorkbench.getState().queue.includes(item)) discardQueuedTodo(todoId);
  } catch (error) {
    useDeliveries.setState({ [todoId]: String(error) });
  }
}

export function syncTodos(hostId: string) {
  const host = useApp.getState().hosts[hostId]!;
  if (!host.pluginsLoaded) return;
  const { enabled, queue } = useWorkbench.getState();
  const on = todosOnline(host);
  if (on !== enabled.includes(hostId)) save({ enabled: on ? [...enabled, hostId] : enabled.filter(id => id !== hostId) });
  if (!on || host.todoStatus) return;
  void loadTodos(hostId);
  for (const item of queue) if (item.hostId === hostId) void deliverTodo(item.command.todoId);
}

// 分页期间通知可能先于同一条的旧摘要到达，删除也要记到最后一页。换连接后丢弃旧拉取。
export async function loadTodos(hostId: string) {
  const host = useApp.getState().hosts[hostId];
  if (!todosOnline(host) || host?.todoStatus === "loading") return;
  const client = clientFor(hostId);
  const updates = new Map<string, TodoSummary | undefined>();
  const todos = new Map<string, TodoSummary>();
  updateHost(hostId, { todoStatus: "loading", todoUpdates: updates });
  try {
    let cursor: string | undefined;
    do {
      const page = await client.request({ type: "ListTodos", cursor });
      if (useApp.getState().hosts[hostId]?.todoUpdates !== updates) return;
      for (const todo of page.todos) todos.set(todo.id, todo);
      cursor = page.nextCursor;
    } while (cursor);
    for (const [id, todo] of updates) {
      if (todo) todos.set(id, todo);
      else todos.delete(id);
    }
    updateHost(hostId, { todos: [...todos.values()], todoStatus: "ready", todoUpdates: undefined });
  } catch {
    if (useApp.getState().hosts[hostId]?.todoUpdates === updates) updateHost(hostId, { todoStatus: "failed", todoUpdates: undefined });
  }
}

export function applyTodoUpdate(hostId: string, { todoId, todo }: TodoUpdated) {
  updateHost(hostId, host => {
    if (!todosOnline(host)) return {};
    host.todoUpdates?.set(todoId, todo);
    const todos = (host.todos ?? []).filter(item => item.id !== todoId);
    if (todo) todos.push(todo);
    return { todos };
  });
}

export function updateTodo(hostId: string, todoId: string, patch: Omit<UpdateTodo, "type" | "todoId">) {
  return clientFor(hostId).request({ type: "UpdateTodo", todoId, ...patch });
}
