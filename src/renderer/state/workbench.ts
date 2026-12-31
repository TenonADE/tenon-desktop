import type { TodoCompletedItem, TodosCreatedItem, CreateTodo, ArtifactSummary, ArtifactUpdated, Project, SaveNote, WorkbenchProject, TodoQuadrant, TodoSummary, TodoUpdated, UpdateTodo } from "@tenonade/protocol";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { t } from "../i18n";
import { pluginEnabled } from "../lib/plugins";
import { folderOf, repositoryFolder } from "../lib/sidebar-groups";
import { clientFor, connections } from "./connections";
import { useShownHosts } from "./shell";
import { LOCAL_HOST, readStored, updateHost, useApp, type AppState, type HostState } from "./store";

export function deviceHost(hosts: AppState["hosts"], deviceId: string) {
  return Object.values(hosts).find(host => host.deviceId === deviceId);
}

export function deviceName(hosts: AppState["hosts"], deviceId: string) {
  return deviceHost(hosts, deviceId)?.name ?? hosts.local.peers.find(p => p.deviceId === deviceId)?.name ?? t("panels.otherComputer");
}

export function workbenchEnabled(host: HostState) {
  return host.relayTier !== "ordinary" && !host.connection.revoked &&
    host.plugins.some(p => p.manifest.id === "workbench" && p.builtin && pluginEnabled(p) && p.status !== "failed");
}

export function workbenchOnline(host?: HostState): host is HostState {
  return host?.connection.status === "open" && !!host.pluginsLoaded && host.features.unifiedWorkbench && workbenchEnabled(host);
}

export interface TodoPlace { hostId: string; projectId?: string }
export interface TodoLink { todoId: string; text?: string }
export interface QueuedItem {
  hostId: string;
  name: string;
  createdAt: number;
  command: CreateTodo | SaveNote;
  link?: TodoLink;
}

export interface NoteEdit {
  title: string;
  markdown: string;
  original: { title: string; markdown: string };
  expectedVersion: number;
}

export interface NewNote {
  place: TodoPlace;
  text: string;
  pasted?: string;
  link?: TodoLink;
}

interface LocalWorkbench {
  edits?: Record<string, NoteEdit>;
  newNote?: NewNote;
  undone?: Record<string, string[]>;
  view: "list" | "quadrants";
  last?: TodoPlace;
  lastNote?: TodoPlace;
  projectHosts: Record<string, string>;
  enabled: string[];
  queue: QueuedItem[];
}

export const useWorkbench = create<LocalWorkbench>(() => ({ view: "list", projectHosts: {}, enabled: [], queue: [] }));
const storageKey = () => useApp.getState().mock ? "tenon:mock-workbench" : "tenon:workbench";

export function restoreWorkbench() {
  const saved = localStorage.getItem(storageKey());
  if (!saved) return useWorkbench.setState(useWorkbench.getInitialState(), true);
  const state: LocalWorkbench = JSON.parse(saved);
  // alpha.23 的网页预览只有临时 ID，恢复时只能用队列里实际存下的正文或网址。
  let changed = false;
  state.queue = state.queue.filter(item => {
    const command = item.command;
    if (command.type !== "SaveNote" || !("noteId" in command)) return true;
    changed = true;
    const { noteId, projects, url } = command as SaveNote & { noteId: string; projects?: WorkbenchProject[] };
    const markdown = command.markdown || url;
    if (!markdown) return false;
    const device = readStored("device", item.hostId);
    const projectId = projects?.find(p => p.deviceId === device.deviceId)?.projectId;
    item.command = { type: "SaveNote", artifactId: noteId, markdown, url, projectId };
    return true;
  });
  if (changed) localStorage.setItem(storageKey(), JSON.stringify(state));
  useWorkbench.setState(state, true);
}

// 落盘成功后才能清空输入框。待发送内容独立于连接，移除电脑也保留。
function save(change: Partial<LocalWorkbench>) {
  const next = { ...useWorkbench.getState(), ...change };
  localStorage.setItem(storageKey(), JSON.stringify(next));
  useWorkbench.setState(next, true);
}

export const setNewNote = (newNote?: NewNote) => save({ newNote });

export function setNoteEdit(key: string, draft?: NoteEdit) {
  const edits = { ...useWorkbench.getState().edits };
  if (draft && (draft.title !== draft.original.title || draft.markdown !== draft.original.markdown)) edits[key] = draft;
  else delete edits[key];
  save({ edits });
}

export function artifactChatPlace(hostId: string, artifact: ArtifactSummary, filter?: TodoPlace): TodoPlace {
  return filter ?? { hostId, projectId: artifact.projectId };
}

export const setTodoView = (view: LocalWorkbench["view"]) => save({ view });

export function canAddTodo(host: HostState, enabled: string[]) {
  if (host.connection.revoked || host.relayTier === "ordinary") return false;
  if (host.connection.status === "open" && (!host.features.plugins || !host.features.unifiedWorkbench)) return false;
  return host.connection.status === "open" && host.pluginsLoaded ? workbenchOnline(host) : enabled.includes(host.id);
}

export function useWorkbenchHosts() {
  const shown = useShownHosts();
  const { enabled, queue } = useWorkbench(useShallow(s => ({ enabled: s.enabled, queue: s.queue })));
  return useApp(useShallow(({ hosts }) => [
    ...shown.filter(id => {
      const host = hosts[id];
      if (!host) return false;
      return workbenchEnabled(host) || canAddTodo(host, enabled) || queue.some(q => q.hostId === id);
    }),
    ...new Set(queue.filter(q => !hosts[q.hostId]).map(q => q.hostId)),
  ]));
}

export function projectKey(hostId: string, project: Project) {
  if (project.repository?.repositoryKey) {
    return JSON.stringify(["repository", project.repository.repositoryKey, repositoryFolder(project)?.replaceAll("\\", "/")]);
  }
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

/** 另一台电脑上的同一个项目。没有就返回 null，不拿别的项目顶替。 */
export function sameProject(from: HostState, projectId: string | null, to: HostState) {
  const project = from.projects.find(p => p.id === projectId);
  const key = project && projectKey(from.id, project);
  return to.projects.find(p => p.kind !== "scratch" && projectKey(to.id, p) === key)?.id ?? null;
}

function defaultHost(hosts: HostState[], last?: { hostId: string }) {
  return hosts.find(h => h.id === last?.hostId) ?? hosts.find(h => h.id === LOCAL_HOST) ?? hosts[0];
}

export function lastNotePlace(hosts: HostState[]): TodoPlace {
  const { lastNote } = useWorkbench.getState();
  const host = defaultHost(hosts, lastNote)!;
  if (lastNote?.hostId === host.id && (!host.projectsLoaded || host.projects.some(p => p.id === lastNote.projectId))) return lastNote;
  return { hostId: host.id };
}

export function lastTodoPlace(hosts: HostState[]): TodoPlace | undefined {
  const { last } = useWorkbench.getState();
  const host = defaultHost(hosts, last);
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
  void deliver(command.todoId);
}

export const rememberArtifactPlace = (lastNote: TodoPlace) => save({ lastNote });

export function saveTodoNote(hostId: string, id: string) {
  const host = useApp.getState().hosts[hostId];
  const todo = host?.todos?.find(row => row.id === id);
  if (!workbenchOnline(host) || !todo || todo.artifact) return;
  const pending = useWorkbench.getState().queue.find(row => row.hostId === hostId && row.link?.todoId === id);
  if (pending) return void deliver(queuedId(pending));
  addNote({ hostId, projectId: todo.projectId }, { title: todo.title, markdown: todo.description?.trim() ? todo.description : todo.title }, { todoId: id });
}

export function addNote(place: TodoPlace, content: Pick<SaveNote, "markdown" | "url" | "title">, link?: TodoLink) {
  const host = useApp.getState().hosts[place.hostId]!;
  const command: SaveNote = { type: "SaveNote", artifactId: crypto.randomUUID(), ...content, projectId: place.projectId };
  const item = { hostId: host.id, name: host.name, createdAt: Date.now(), command, link };
  save({ ...((!link || link.text) && { newNote: undefined, lastNote: place }), queue: [...useWorkbench.getState().queue, item] });
  void deliver(command.artifactId);
}

export function recentTodoChat(todo: TodoSummary) {
  if (todo.status === "inProgress") return todo.sessions.toSorted((a, b) => b.usedAt - a.usedAt)[0];
}

export function openTodo(hostId: string, todoId: string) {
  useApp.setState({ page: "workbench", artifactSelection: undefined, todoSelection: { hostId, todoId } });
}

export const queuedId = ({ command }: QueuedItem) => command.type === "CreateTodo" ? command.todoId : command.artifactId;

// null 表示正在送达，失败保留原因供重试。重启后只恢复队列。
export const useDeliveries = create<Record<string, string | null>>(() => ({}));

export function discardQueued(id: string) {
  save({ queue: useWorkbench.getState().queue.filter(item => queuedId(item) !== id) });
  const deliveries = { ...useDeliveries.getState() };
  delete deliveries[id];
  useDeliveries.setState(deliveries, true);
}

export function changeDestination(id: string, host: HostState) {
  save({ queue: useWorkbench.getState().queue.map(item => item.command.type !== "CreateTodo" || item.command.todoId !== id ? item : {
    ...item, hostId: host.id, name: host.name, command: { ...item.command, projectId: undefined },
  }) });
  void deliver(id);
}

export function todoParts(text: string) {
  return text.split(/(https?:\/\/[^\s<>"，。；！？、（）]+|(?<![\w@.])(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s<>"，。；！？、（）]*)?)/gi).map((part, i) => {
    return { part, link: i % 2 ? part.replace(/[.,;:!?)\]]+$/, "") : undefined };
  });
}

export function artifactLinkPatch(todo: TodoSummary, text: string, note: Pick<ArtifactSummary, "id" | "title">) {
  const patch: Omit<UpdateTodo, "type" | "todoId"> = { artifactId: note.id };
  // 只替换完整链接，避免把 /a 从另一条 /abc 中删掉。
  function remove(value: string) {
    return todoParts(value).map(({ part, link }) => link === text ? part.slice(text.length) : part).join("");
  }
  const clean = (value: string) => value.trim().replace(/ +(?=[ ，。；！？、,.;!?])/g, "");
  const title = remove(todo.title);
  if (title !== todo.title) patch.title = clean(title) || note.title;
  if (todo.description) {
    const description = remove(todo.description);
    if (description !== todo.description) patch.description = clean(description) || null;
  }
  return patch;
}

export async function deliver(id: string) {
  const item = useWorkbench.getState().queue.find(q => queuedId(q) === id);
  if (!item || !workbenchOnline(useApp.getState().hosts[item.hostId])) return;
  if (useDeliveries.getState()[id] === null) return;
  useDeliveries.setState({ [id]: null });
  try {
    const { command, link, hostId } = item;
    const result = await clientFor(hostId).request(command);
    if (link && result.type === "ArtifactPublished") {
      // 关联前再核对最新待办，不能覆盖其他产物，也不重复写已成功的关联。
      const todo = useApp.getState().hosts[hostId]?.todos?.find(candidate => candidate.id === link.todoId);
      if (!todo) throw new Error(t("notes.linkChanged"));
      if (todo.artifact?.id !== id) {
        if (todo.artifact) {
          useDeliveries.setState({ [id]: t("workbench.alreadyLinked") });
          return;
        }
        const patch = link.text ? artifactLinkPatch(todo, link.text, result.artifact) : { artifactId: id };
        if (link.text && patch.title === undefined && patch.description === undefined) throw new Error(t("notes.linkChanged"));
        await updateTodo(hostId, todo.id, patch);
      }
    }
    if (useWorkbench.getState().queue.includes(item)) discardQueued(id);
  } catch (error) {
    useDeliveries.setState({ [id]: item.link && !item.link.text ? t("workbench.retryNote") : String(error) });
  }
}

export function syncWorkbench(hostId: string) {
  const host = useApp.getState().hosts[hostId]!;
  if (!host.pluginsLoaded) return;
  const { enabled, queue } = useWorkbench.getState();
  const on = workbenchOnline(host);
  if (on !== enabled.includes(hostId)) save({ enabled: on ? [...enabled, hostId] : enabled.filter(id => id !== hostId) });
  if (!on || host.todoStatus) return;
  void loadArtifacts(hostId);
  void loadTodos(hostId);
  for (const item of queue) if (item.hostId === hostId && !item.link) void deliver(queuedId(item));
}

// 分页期间通知可能先于同一条的旧摘要到达，删除也要记到最后一页。换连接后丢弃旧拉取。
async function paged<T extends { id: string }>(updates: Map<string, T | undefined>, current: () => boolean,
  read: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string }>) {
  const items = new Map<string, T>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    if (!current()) return;
    for (const item of page.items) items.set(item.id, item);
    cursor = page.nextCursor;
  } while (cursor);
  for (const [id, item] of updates) {
    if (item) items.set(id, item);
    else items.delete(id);
  }
  return [...items.values()];
}

export function artifactNote(host: HostState | undefined, id: string) {
  if (host?.connection.status !== "open") return t("panels.offline");
  if (host.relayTier === "ordinary") return t("panels.artifactRelay");
  if (!host.features.unifiedWorkbench || !host.features.artifactFiles) return t("workbench.upgrade", { name: host.name });
  if (!workbenchEnabled(host)) return t("panels.disabled", { name: t("workbench.title") });
  if (host.removedArtifacts?.has(id)) return t("artifacts.deleted");
}

export function applyArtifactUpdate(hostId: string, { artifactId, artifact }: ArtifactUpdated) {
  updateHost(hostId, host => {
    if (!workbenchOnline(host)) return {};
    host.artifactUpdates?.set(artifactId, artifact);
    const removedArtifacts = new Set(host.removedArtifacts);
    const artifacts = (host.artifacts ?? []).filter(a => a.id !== artifactId);
    if (artifact) {
      removedArtifacts.delete(artifactId);
      artifacts.push(artifact);
    } else removedArtifacts.add(artifactId);
    return { artifacts, removedArtifacts };
  });
}

export async function loadArtifacts(hostId: string) {
  const host = useApp.getState().hosts[hostId];
  if (!workbenchOnline(host) || host.artifactStatus === "loading") return;
  const client = clientFor(hostId);
  const updates = new Map<string, ArtifactSummary | undefined>();
  const current = () => useApp.getState().hosts[hostId]?.artifactUpdates === updates;
  updateHost(hostId, { artifactStatus: "loading", artifactUpdates: updates });
  try {
    const artifacts = await paged(updates, current, async cursor => {
      const page = await client.request({ type: "ListArtifacts", cursor });
      return { items: page.artifacts, nextCursor: page.nextCursor };
    });
    if (!artifacts || !current()) return;
    updateHost(hostId, state => {
      const removedArtifacts = new Set(state.removedArtifacts);
      for (const item of artifacts) removedArtifacts.delete(item.id);
      return { artifacts, removedArtifacts, artifactStatus: "ready", artifactUpdates: undefined };
    });
  } catch {
    if (current()) updateHost(hostId, { artifactStatus: "failed", artifactUpdates: undefined });
  }
}

export async function deleteArtifact(hostId: string, artifactId: string) {
  const client = clientFor(hostId);
  await client.request({ type: "DeleteArtifact", artifactId });
  if (connections.get(hostId)?.client === client) applyArtifactUpdate(hostId, { type: "ArtifactUpdated", artifactId });
}

export async function loadTodos(hostId: string) {
  const host = useApp.getState().hosts[hostId];
  if (!workbenchOnline(host) || host?.todoStatus === "loading") return;
  const client = clientFor(hostId);
  const updates = new Map<string, TodoSummary | undefined>();
  const current = () => useApp.getState().hosts[hostId]?.todoUpdates === updates;
  updateHost(hostId, { todoStatus: "loading", todoUpdates: updates });
  try {
    const todos = await paged(updates, current, async cursor => {
      const page = await client.request({ type: "ListTodos", cursor });
      return { items: page.todos, nextCursor: page.nextCursor };
    });
    if (!todos || !current()) return;
    updateHost(hostId, { todos, todoStatus: "ready", todoUpdates: undefined });
    for (const item of useWorkbench.getState().queue) if (item.hostId === hostId && item.link) void deliver(queuedId(item));
  } catch {
    if (current()) updateHost(hostId, { todoStatus: "failed", todoUpdates: undefined });
  }
}

export function applyTodoUpdate(hostId: string, { todoId, todo }: TodoUpdated) {
  updateHost(hostId, host => {
    if (!workbenchOnline(host)) return {};
    host.todoUpdates?.set(todoId, todo);
    const todos = (host.todos ?? []).filter(item => item.id !== todoId);
    if (todo) todos.push(todo);
    return { todos };
  });
}

export function updateTodo(hostId: string, todoId: string, patch: Omit<UpdateTodo, "type" | "todoId">) {
  return clientFor(hostId).request({ type: "UpdateTodo", todoId, ...patch });
}

export function moveProblem(from: HostState, to: HostState) {
  if (!workbenchOnline(from) || !workbenchOnline(to)) return t("workbench.moveOffline");
  const old = [from, to].find(host => !host.features.resourceAccess || !host.deviceId);
  if (old) return t("workbench.upgrade", { name: old.name });
}

export async function changeTodoProject(hostId: string, todoId: string, place: TodoPlace) {
  if (place.hostId === hostId) return updateTodo(hostId, todoId, { projectId: place.projectId ?? null });
  const { hosts } = useApp.getState();
  const from = hosts[hostId];
  const to = hosts[place.hostId];
  if (!from || !to || !place.projectId) throw new Error(t("workbench.moveOffline"));
  const problem = moveProblem(from, to);
  if (problem) throw new Error(problem);
  const client = clientFor(hostId);
  const { todo } = await client.request({ type: "GetTodo", todoId });
  if (todo.id !== todoId) throw new Error(t("workbench.moveConflict"));
  const artifactDevice = todo.artifact?.deviceId ?? from.deviceId;
  const moved = { ...todo, projectId: place.projectId,
    artifact: todo.artifact && { ...todo.artifact, deviceId: artifactDevice === to.deviceId ? undefined : artifactDevice } };
  const { todo: saved } = await clientFor(to.id).request({ type: "ImportTodo", todo: moved });
  // 按 ID 去重时返回的是目标已有的内容。两边有一边改过，就不能删除原条目。
  const current = useApp.getState().hosts[hostId]?.todos?.find(row => row.id === todoId);
  if (current?.updatedAt !== todo.updatedAt || saved.id !== todoId || saved.projectId !== moved.projectId ||
      saved.updatedAt !== todo.updatedAt || saved.createdAt !== todo.createdAt || saved.status !== todo.status ||
      saved.title !== todo.title || saved.description !== todo.description || saved.dueDate !== todo.dueDate ||
      saved.completedAt !== todo.completedAt || saved.quadrant !== todo.quadrant || saved.artifact?.id !== todo.artifact?.id ||
      saved.artifact?.deviceId !== moved.artifact?.deviceId || saved.sessions.length !== todo.sessions.length ||
      saved.sessions.some((s, i) => s.deviceId !== todo.sessions[i]!.deviceId || s.sessionId !== todo.sessions[i]!.sessionId ||
        s.title !== todo.sessions[i]!.title || s.usedAt !== todo.sessions[i]!.usedAt)) {
    throw new Error(t("workbench.moveConflict"));
  }
  try {
    await client.request({ type: "DeleteTodo", todoId });
  } catch {
    throw new Error(t("workbench.moveAgain", { name: to.name }));
  }
  const project = to.projects.find(p => p.id === place.projectId);
  if (project) save({ projectHosts: { ...useWorkbench.getState().projectHosts, [projectKey(to.id, project)]: to.id } });
}

export type WorkbenchResult = TodosCreatedItem | TodoCompletedItem;

export function resultHost(state: AppState, hostId: string, item: WorkbenchResult) {
  const deviceId = item.type === "todoCompleted" && item.todo.deviceId;
  return deviceId ? deviceHost(state.hosts, deviceId) : state.hosts[hostId];
}

export const resultKey = (hostId: string, sessionId: string, item: WorkbenchResult) =>
  JSON.stringify([hostId, sessionId, item.id]);

/** 回放时只把本机确认撤销过的标为已撤销。其他变动按当前摘要展示。 */
export function resultRows(host: HostState | undefined, item: WorkbenchResult, undone: string[] = [], turnEnd?: number) {
  const ready = !!host && !!workbenchOnline(host) && host.todoStatus === "ready";
  return (item.type === "todosCreated" ? item.todos : [item.todo]).map(card => {
    const id = card.todoId;
    const todo = ready ? host.todos?.find(candidate => candidate.id === id) : undefined;
    const project = todo && host?.projects.find(p => p.id === todo.projectId);
    const end = item.endedAt ?? turnEnd;
    const status = (() => {
      if (undone.includes(id)) return "undone";
      if (!ready) return;
      if (!todo) return "deleted";
      if (item.type === "todoCompleted") {
        if (todo.status !== "completed") return todo.status;
        // 后来又勾过一次，不能用旧卡片撤销新的完成记录。
        if (end !== undefined && todo.completedAt !== undefined && todo.completedAt > end) return "completed";
        return;
      }
      if (todo.status !== "pending") return todo.status;
      if (todo.updatedAt !== todo.createdAt || todo.title !== card.title || todo.projectId !== card.project?.projectId ||
          todo.quadrant !== card.quadrant) return "changed";
    })();
    return { id, title: todo?.title ?? card.title,
      projects: project ? [{ name: project.name, deviceId: project.deviceId, projectId: project.id }]
        : card.project && (!todo || todo.projectId === card.project.projectId) ? [card.project] : [],
      quadrant: todo ? todo.quadrant : card.quadrant, status, canUndo: ready && !status, canOpen: ready && !!todo } as const;
  });
}

export async function undoResult(sessionId: string, item: WorkbenchResult) {
  const slice = useApp.getState().sessions[sessionId]!;
  const hostId = resultHost(useApp.getState(), slice.hostId, item)?.id;
  if (!hostId) return;
  const key = resultKey(slice.hostId, sessionId, item);
  const rows = () => resultRows(useApp.getState().hosts[hostId], item, useWorkbench.getState().undone?.[key],
    item.turnId ? slice.turnTimes[item.turnId]?.endedAt : undefined);
  for (const { id } of rows()) {
    // 上一条请求期间可能收到别处的修改。逐条核对，失败后可只重试余下的。
    if (!rows().some(row => row.id === id && row.canUndo)) continue;
    if (item.type === "todoCompleted") await updateTodo(hostId, id, { status: item.previousStatus });
    else await clientFor(hostId).request({ type: "DeleteTodo", todoId: id });
    const { undone } = useWorkbench.getState();
    save({ undone: { ...undone, [key]: [...undone?.[key] ?? [], id] } });
  }
}
