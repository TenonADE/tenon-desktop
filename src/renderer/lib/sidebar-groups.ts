// 侧栏的归类、父子层级、分组、状态视图的分区、“再显示 N 个”、最近活动排序和“需要你”。纯函数，不依赖 React。
import type { Group, Project, SavedGroup, Session, SessionPin } from "@tenonade/protocol";

export interface TaskNode {
  id: string;
  children: TaskNode[];
}

type Sessions = Record<string, Session | undefined>;

/** 侧栏里顶层对话的去处，每个只出现一次。两种视图共用。 */
export interface SidebarTasks {
  agents: TaskNode[];
  /** 总管 ID → 它的话题。 */
  topics: Record<string, TaskNode[]>;
  /** 没到提醒时间的，先到的在前。 */
  later: TaskNode[];
  /** 全局置顶，后置顶的在前。 */
  pinned: TaskNode[];
  /** 其余的，最近活动的在前。 */
  tasks: TaskNode[];
  /** Domo 派出的，不在侧栏里列出，见它的右侧边栏。 */
  dispatched: TaskNode[];
}

export interface ChatGroup {
  id: string;
  tasks: TaskNode[];
}

export interface TaskFolder {
  hostId: string;
  /** 代表这个文件夹的项目 ID，或 SCRATCH、OTHER。 */
  id: string;
  /** 带上电脑，见 folderPath。 */
  key: string;
  project?: Project;
  /** 所属项目分组的 ID。 */
  group?: string;
  pins: TaskNode[];
  /** 对话分组排在没分组的前面。 */
  groups: ChatGroup[];
  tasks: TaskNode[];
  /** 有对话显示在置顶、稍后提醒或跨项目的对话分组里。 */
  moved: boolean;
}

export interface ProjectGroup {
  id: string;
  name: string;
  /** 成员在几个项目里的对话分组，排在各项目前面。 */
  chats: ChatGroup[];
  folders: TaskFolder[];
}

export interface HostTasks {
  pins: TaskNode[];
  groups: ProjectGroup[];
  folders: TaskFolder[];
}

/** 按项目时各个顶层对话的位置，Domo、稍后提醒和全局置顶见 SidebarTasks。 */
export interface FolderTasks {
  /** 跨电脑的项目分组，里面的项目不在各自的电脑下重复。 */
  shared: ProjectGroup[];
  hosts: Record<string, HostTasks>;
}

/** 临时工作区和找不到项目的任务归到哪里，不会和项目 ID 冲突。 */
export const SCRATCH = "\u0000scratch";
export const OTHER = "\u0000other";

/** 每个分组先显示这么多条。 */
export const VISIBLE = 5;

/** 子任务的父任务，可能在另一台电脑上。 */
const parentOf = (session: Session) => session.parentSessionId ?? session.delegatedFrom?.sessionId;

/** id 是不是 rootId 自己或它在同一台电脑上的下级，总管的话题也算。 */
export function withinTask(sessionOf: (id: string) => Session | undefined, id: string, rootId: string): boolean {
  for (let at: string | undefined = id; at;) {
    if (at === rootId) return true;
    const session = sessionOf(at);
    at = session && !session.delegatedFrom?.peerId ? parentOf(session) ?? session.topicOf : undefined;
  }
  return false;
}

/** 顶层任务和它们的子任务。父任务在列表里时，子任务归到它下面，除非 detached。 */
export function taskTree(order: string[], sessions: Sessions, detached: (session: Session, parentId: string) => boolean = () => false): TaskNode[] {
  const nodes = new Map(order.map((id): [string, TaskNode] => [id, { id, children: [] }]));
  return [...nodes.values()].filter((node) => {
    const session = sessions[node.id];
    const parentId = session && parentOf(session);
    const parent = parentId && !detached(session, parentId) ? nodes.get(parentId) : undefined;
    parent?.children.push(node);
    return !parent;
  });
}

/** 总管，以及话题所属的任务。解绑过的总管仍带着它的话题。 */
export const agentsIn = (order: string[], sessions: Sessions, isAgent: (id: string) => boolean): Set<string> =>
  new Set(order.flatMap((id) => sessions[id]?.topicOf ?? (isAgent(id) ? id : [])));

export function repositoryFolder({ repository, path }: Project) {
  return repository && path.slice(repository.root.length);
}

/** 同一仓库里，只有相对工作树根目录的路径也相同才合到一行。 */
export function sameFolder(a: Project, b: Project): boolean {
  if (!a.repository || !b.repository) return a.id === b.id;
  return a.repository.id === b.repository.id && repositoryFolder(a) === repositoryFolder(b);
}

/** 代表项目所在文件夹的项目：同一仓库的几个工作树归到主工作树，没登记主工作树时归到第一个。 */
export function folderOf(projects: Project[], project: Project): Project {
  const { repository } = project;
  if (!repository) return project;
  const same = projects.filter((item) => sameFolder(project, item));
  return same.find((item) => !item.repository!.worktree) ?? same[0] ?? project;
}

/** 任务所在的文件夹：代表它的项目 ID，或 SCRATCH、OTHER。 */
export function folderKey(projects: Project[], projectId: string | undefined): string {
  const project = projects.find((item) => item.id === projectId);
  return !project ? OTHER : project.kind === "scratch" ? SCRATCH : folderOf(projects, project).id;
}

/** 不同电脑上的项目 ID 可能相同，加上电脑。 */
const folderPath = (hostId: string, id: string) => `${hostId}/${id}`;

/** 文件夹所属的项目分组，任一工作树的都算。 */
const projectGroupOf = (projects: Project[], folder: Project) => projects.find((item) => item.group && folderOf(projects, item) === folder)?.group?.id;

/** 对话所在的文件夹和项目分组，决定它能进哪些对话分组。 */
export interface ChatPlace {
  folder: string;
  group?: string;
}

export function chatPlace(hostId: string, projects: Project[], projectId: string | undefined): ChatPlace {
  const id = folderKey(projects, projectId);
  const project = projects.find((item) => item.id === id);
  return { folder: folderPath(hostId, id), group: project && projectGroupOf(projects, project) };
}

/** 对话分组的成员都在同一个项目，或都在同一个项目分组里。 */
export const canJoin = (place: ChatPlace, members: ChatPlace[]): boolean =>
  members.every(({ folder }) => folder === place.folder) || (place.group !== undefined && members.every(({ group }) => group === place.group));

/** folders 离开项目分组时，里面要退出对话分组的对话：同组还有其他项目的成员。 */
export function leavingChats<T extends { groupId: string; folder: string }>(members: T[], folders: ReadonlySet<string>): T[] {
  const groups = Map.groupBy(members, ({ groupId }) => groupId);
  return members.filter(({ groupId, folder }) => folders.has(folder) && groups.get(groupId)!.some((other) => other.folder !== folder));
}

/** 当前的置顶。旧数据只有 pinned，都是全局置顶，置顶时间未知。 */
export const pinOf = (session: Session | undefined): SessionPin | undefined =>
  session?.pin ?? (session?.pinned ? { scope: "global", at: 0 } : undefined);

/** 后置顶的在前，时间未知的在最后。 */
const byPin = (tasks: TaskNode[], sessions: Sessions) => tasks.toSorted((a, b) => pinOf(sessions[b.id])!.at - pinOf(sessions[a.id])!.at);

/** 任务或它的子任务里有没有 ids 里的。 */
const includesTask = (node: TaskNode, ids: ReadonlySet<string>): boolean => ids.has(node.id) || node.children.some((child) => includesTask(child, ids));

/** 任务和它的全部子任务的 ID。 */
export const idsOf = (nodes: TaskNode[]): string[] => nodes.flatMap(({ id, children }) => [id, ...idsOf(children)]);

function splitGroups(nodes: TaskNode[], sessions: Sessions): Pick<TaskFolder, "groups" | "tasks"> {
  const groups = Map.groupBy(nodes, ({ id }) => sessions[id]?.group?.id);
  const tasks = groups.get(undefined) ?? [];
  return { groups: [...groups].flatMap(([id, members]) => id === undefined ? [] : { id, tasks: members }), tasks };
}

/** 项目、项目分组和电脑里显示的全部顶层对话。 */
export const inFolder = ({ pins, groups, tasks }: TaskFolder): TaskNode[] => [...pins, ...groups.flatMap((group) => group.tasks), ...tasks];
export const inProjectGroup = ({ chats, folders }: ProjectGroup): TaskNode[] => [...chats.flatMap((group) => group.tasks), ...folders.flatMap(inFolder)];
export const inHost = ({ pins, groups, folders }: HostTasks): TaskNode[] => [...pins, ...groups.flatMap(inProjectGroup), ...folders.flatMap(inFolder)];

/**
 * 把任务分到总管、话题、稍后提醒、全局置顶和其余。原生子 Agent 只在正文里显示，同项目委派挂在父对话下；
 * 其他项目派出的在自己的项目里单独列出，总管派出的只列用户置顶的。需要用户处理的不进稍后提醒。
 */
export function sortTasks(order: string[], sessions: Sessions, { agents, dispatched, folders, snoozed, needs, activeAt, lastUserMessageAt }: {
  agents: ReadonlySet<string>;
  /** 总管派出的，隔着几层也算。 */
  dispatched: ReadonlySet<string>;
  /** 任务 ID → 所在的文件夹，见 ChatPlace。 */
  folders: Record<string, string>;
  snoozed: ReadonlySet<string>;
  needs: ReadonlySet<string>;
  activeAt(id: string): number;
  lastUserMessageAt(id: string): number | undefined;
}): SidebarTasks {
  const chats = order.filter(id => sessions[id]?.kind !== "subagent");
  const top = taskTree(chats, sessions, (session, parentId) =>
    agents.has(session.id) || agents.has(parentId) || folders[session.id] !== folders[parentId]);
  const result: SidebarTasks = { agents: [], topics: {}, later: [], pinned: [], tasks: [], dispatched: [] };
  // 话题保持原顺序。Domo 只看主对话里的用户发言。
  const others = top.filter((node) => {
    const topicOf = sessions[node.id]?.topicOf;
    if (topicOf) (result.topics[topicOf] ??= []).push(node);
    else if (agents.has(node.id)) result.agents.push(node);
    else return true;
    return false;
  });
  result.agents.sort((a, b) => (lastUserMessageAt(b.id) ?? -1) - (lastUserMessageAt(a.id) ?? -1) ||
    (sessions[b.id]?.createdAt ?? 0) - (sessions[a.id]?.createdAt ?? 0));
  for (const node of byRecent(others, activeAt)) {
    if (dispatched.has(node.id) && !pinOf(sessions[node.id])) result.dispatched.push(node);
    else if (snoozed.has(node.id) && !includesTask(node, needs)) result.later.push(node);
    else if (pinOf(sessions[node.id])?.scope === "global") result.pinned.push(node);
    else result.tasks.push(node);
  }
  result.later.sort((a, b) => sessions[a.id]!.snoozedUntil! - sessions[b.id]!.snoozedUntil!);
  result.pinned = byPin(result.pinned, sessions);
  return result;
}

/**
 * 按项目排列，“无项目”在每台电脑的最后。分组放在能装下全部成员的那一层：项目分组跨电脑时单列；
 * 对话分组的成员在同一个项目分组的几个项目里时，放在那个项目分组下，否则各项目分别列出自己的成员。
 */
export function groupTasks(hosts: { id: string; projects: Project[] }[], { pinned, later, tasks }: Pick<SidebarTasks, "pinned" | "later" | "tasks">, sessions: Sessions, folders: Record<string, string>): FolderTasks {
  const all = hosts.flatMap(({ id: hostId, projects }) => {
    const folder = (id: string, project?: Project): TaskFolder => ({
      hostId, id, key: folderPath(hostId, id), project, group: project && projectGroupOf(projects, project), pins: [], groups: [], tasks: [], moved: false,
    });
    const named = projects.filter((project) => project.kind !== "scratch" && folderOf(projects, project) === project);
    return [...named.map((project) => folder(project.id, project)), folder(OTHER), folder(SCRATCH)];
  });
  const byKey = new Map(all.map((folder) => [folder.key, folder]));
  const placeOf = ({ id }: TaskNode) => byKey.get(folders[id]!)!;

  // 对话分组 ID → 放在哪个项目分组下。暂时置顶或稍后提醒的成员也算，分组不会来回移动。
  const across = new Map<string, string>();
  for (const [id, members] of Map.groupBy([...tasks, ...pinned, ...later], (node) => sessions[node.id]?.group?.id)) {
    const places = [...new Set(members.map(placeOf))];
    const group = places[0]!.group;
    if (id !== undefined && group !== undefined && places.length > 1 && places.every((place) => place.group === group)) across.set(id, group);
  }

  for (const node of [...pinned, ...later]) placeOf(node).moved = true;
  const devicePins: Record<string, TaskNode[]> = {};
  const chats: Record<string, TaskNode[]> = {};
  for (const node of tasks) {
    const place = placeOf(node);
    const scope = pinOf(sessions[node.id])?.scope;
    const group = across.get(sessions[node.id]?.group?.id ?? "");
    if (scope === "project") place.pins.push(node);
    else if (scope !== "device" && group === undefined) place.tasks.push(node);
    else {
      place.moved = true;
      (scope === "device" ? devicePins[place.hostId] ??= [] : chats[group!] ??= []).push(node);
    }
  }

  const listed = all.filter((folder) => folder.project || folder.pins.length || folder.tasks.length)
    .map((folder) => ({ ...folder, ...splitGroups(folder.tasks, sessions), pins: byPin(folder.pins, sessions) }));
  const names = new Map(groupNames(hosts.flatMap(({ id: hostId, projects }) => projects.map(({ group }) => ({ hostId, group })))).map(({ id, name }) => [id, name]));
  const groups = [...Map.groupBy(listed, ({ group }) => group)].flatMap(([id, members]): ProjectGroup[] =>
    id === undefined ? [] : [{ id, name: names.get(id)!, chats: splitGroups(chats[id] ?? [], sessions).groups, folders: members }]);
  const single = (group: ProjectGroup) => group.folders.every(({ hostId }) => hostId === group.folders[0]!.hostId);
  return {
    shared: groups.filter((group) => !single(group)),
    hosts: Object.fromEntries(hosts.map(({ id }): [string, HostTasks] => [id, {
      pins: byPin(devicePins[id] ?? [], sessions),
      groups: groups.filter((group) => single(group) && group.folders[0]!.hostId === id),
      folders: listed.filter(({ hostId, group }) => hostId === id && group === undefined),
    }])),
  };
}

export interface GroupName extends Group {
  updatedAt: number;
  /** 名字不同、要改正的电脑。 */
  outdated: string[];
}

/** 成员里现有的分组，对话分组和项目分组共用。各台电脑上的名字不同时，取最后改的。 */
export function groupNames(members: { hostId: string; group?: SavedGroup }[]): GroupName[] {
  const groups = new Map<string, GroupName>();
  const grouped = members.flatMap(({ hostId, group }) => group ? [{ hostId, ...group }] : []);
  for (const { id, name, updatedAt } of grouped) {
    const known = groups.get(id);
    if (!known || updatedAt > known.updatedAt) groups.set(id, { id, name, updatedAt, outdated: [] });
  }
  for (const { hostId, id, name } of grouped) {
    const { name: latest, outdated } = groups.get(id)!;
    if (name !== latest && !outdated.includes(hostId)) outdated.push(hostId);
  }
  return [...groups.values()];
}

/** 超出 VISIBLE 的任务收起来，keep 里的（连同它的父任务）始终显示。能收起的不足 2 条时全部显示，hidden 为 0。 */
export function foldTasks(tasks: TaskNode[], keep: ReadonlySet<string>): { visible: TaskNode[]; hidden: number } {
  const visible = tasks.filter((task, index) => index < VISIBLE || includesTask(task, keep));
  const hidden = tasks.length - visible.length;
  return hidden >= 2 ? { visible, hidden } : { visible: tasks, hidden: 0 };
}

const latest = (node: TaskNode, activeAt: (id: string) => number): number =>
  Math.max(activeAt(node.id), ...node.children.map((child) => latest(child, activeAt)));

/** 最近有活动的在前，子任务的活动也算父任务的。没有时间（0）的排在后面，保持原顺序。 */
export function byRecent(tasks: TaskNode[], activeAt: (id: string) => number): TaskNode[] {
  return tasks.map(({ id, children }) => ({ id, children: byRecent(children, activeAt) })).toSorted((a, b) => latest(b, activeAt) - latest(a, activeAt));
}

export const RECENT_RANGES = ["today", "h12", "h24", "h48"] as const;
export type RecentRange = (typeof RECENT_RANGES)[number];

/** 最近范围从什么时候开始。今天从本机时间零点算起。 */
export const recentSince = (range: RecentRange, now: number): number =>
  range === "today" ? new Date(now).setHours(0, 0, 0, 0) : now - Number(range.slice(1)) * 3_600_000;

type Place = "review" | "running" | "recent" | "earlier";

/** 状态视图的分区。总管、话题和稍后提醒见 SidebarTasks。 */
export interface Activity extends Record<Place, TaskNode[]> {
  /** 需要用户处理的子任务也单独列出，不再留在父任务下。 */
  needs: TaskNode[];
  pinned: TaskNode[];
}

/** 每个顶层对话归入第一个符合的分区。 */
export function byActivity({ pinned, tasks }: Pick<SidebarTasks, "pinned" | "tasks">, { needs, due, unread, busy, since, activeAt }: {
  /** 需要用户处理的，话题也算，总管自己的不算。 */
  needs: string[];
  /** 提醒时间到了的。 */
  due: ReadonlySet<string>;
  /** 跑完还没看过，或看过还没切走的。 */
  unread: ReadonlySet<string>;
  /** 自己在跑、在等或有后台工作的，子任务也算。 */
  busy: ReadonlySet<string>;
  since: number;
  activeAt(id: string): number;
}): Activity {
  const asked = new Map(needs.map((id): [string, TaskNode] => [id, { id, children: [] }]));
  /** 取走需要用户处理的，返回剩下的。 */
  const take = (nodes: TaskNode[]): TaskNode[] => nodes.flatMap(({ id, children }) => {
    const node = { id, children: take(children) };
    if (!asked.has(id)) return node;
    asked.set(id, node);
    return [];
  });
  const placeOf = (task: TaskNode): Place => {
    if (due.has(task.id) || unread.has(task.id)) return "review";
    if (includesTask(task, busy)) return "running";
    return latest(task, activeAt) >= since ? "recent" : "earlier";
  };

  const places: Record<Place, TaskNode[]> = { review: [], running: [], recent: [], earlier: [] };
  for (const task of tasks) {
    const [node] = take([task]);
    if (node) places[placeOf(task)].push(node);
  }
  return {
    pinned: take(pinned),
    // 到这里子任务也取完了。
    needs: [...asked.values()].sort((a, b) => latest(b, activeAt) - latest(a, activeAt)),
    ...places,
  };
}

export interface Need {
  id: string;
  /** 总管任务面板里要用户决定什么，不含在各任务里等着的审批和提问。 */
  note?: string;
  count: number;
  /** Domo 自己的待办只标在 Domo 行上，原生子 Agent 的待办仍要能从“需要你”进入。 */
  native?: boolean;
}

/** 先按实际会话去掉任务面板里重复的待办，再把原生子 Agent 的待办归到所属对话。 */
export function chatNeeds(rows: Need[], owners: Map<string, string>): Need[] {
  const chats = new Map<string, Need>();
  for (const row of rows) {
    const id = owners.get(row.id) ?? row.id;
    const chat = chats.get(id) ?? { id, count: 0 };
    if (id !== row.id) chat.native = true;
    chat.count += row.count;
    chat.note ??= row.note;
    chats.set(id, chat);
  }
  return [...chats.values()];
}

/** 总管任务面板里等你决定的一件事：写的是什么，在哪个任务里。审批和提问带 itemId。 */
export interface BoardItem {
  text: string;
  sessionId?: string;
  itemId?: string;
}

/** 等你处理或刚出错的任务（见 needOf），子任务也算，等你的在前。面板上在各任务里等着的事由那个任务列出，其余的归总管自己。 */
export function needsYou(tasks: TaskNode[], needOf: (id: string) => "waiting" | "error" | undefined, boardOf: (id: string) => BoardItem[] | undefined): Need[] {
  const waiting = new Set(idsOf(tasks).filter((id) => needOf(id) === "waiting"));
  const rows: Record<"waiting" | "error", Need[]> = { waiting: [], error: [] };
  const visit = ({ id, children }: TaskNode) => {
    const board = boardOf(id);
    const need = needOf(id);
    const own = board?.filter(({ sessionId }) => sessionId === undefined || sessionId === id || !waiting.has(sessionId)) ?? [];
    const note = own.find(({ sessionId, itemId }) => !(sessionId === id && itemId && need === "waiting"))?.text;
    const extra = need === "error" || (need && !own.length);
    const count = own.length + (extra ? 1 : 0);
    if (count) rows[own.length || need === "waiting" ? "waiting" : "error"].push({ id, count, ...(note !== undefined && { note }) });
    for (const child of children) visit(child);
  };
  for (const task of tasks) visit(task);
  return [...rows.waiting, ...rows.error];
}
