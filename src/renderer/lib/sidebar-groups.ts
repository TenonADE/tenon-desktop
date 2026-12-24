// 侧栏的归类、父子层级、分组、“再显示 N 个”、最近活动排序和“需要你”。纯函数，不依赖 React。
import type { Group, Project, Session, SessionPin } from "@tenonade/protocol";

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
}

export interface TaskFolder {
  /** 代表这个文件夹的项目 ID，或 SCRATCH、OTHER。 */
  key: string;
  project?: Project;
  /** 所属的项目分组。 */
  group?: Group;
  pins: TaskNode[];
  groups: { id: string; tasks: TaskNode[] }[];
  tasks: TaskNode[];
  /** 有对话显示在置顶或稍后提醒里。 */
  moved: boolean;
}

export interface HostTasks {
  pins: TaskNode[];
  groups: { group: Group; folders: TaskFolder[] }[];
  folders: TaskFolder[];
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

/** 代表项目所在文件夹的项目：同一仓库的几个工作树归到主工作树，没登记主工作树时归到第一个。 */
export function folderOf(projects: Project[], project: Project): Project {
  const { repository } = project;
  if (!repository) return project;
  const same = projects.filter((item) => item.repository?.id === repository.id);
  return same.find((item) => !item.repository!.worktree) ?? same[0] ?? project;
}

/** 任务所在的文件夹：代表它的项目 ID，或 SCRATCH、OTHER。 */
export function folderKey(projects: Project[], projectId: string | undefined): string {
  const project = projects.find((item) => item.id === projectId);
  return !project ? OTHER : project.kind === "scratch" ? SCRATCH : folderOf(projects, project).id;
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

/**
 * 把任务分到总管、话题、稍后提醒、全局置顶和其余。原生子助手，以及同一个文件夹里派出的子任务归到父任务下；
 * 总管或其他项目派出的在自己的项目里单独列出。需要用户处理的不进稍后提醒。
 */
export function sortTasks(order: string[], sessions: Sessions, { agents, folders, snoozed, needs, activeAt }: {
  agents: ReadonlySet<string>;
  /** 任务 ID → 所在的电脑和文件夹。 */
  folders: Record<string, string>;
  snoozed: ReadonlySet<string>;
  needs: ReadonlySet<string>;
  activeAt(id: string): number;
}): SidebarTasks {
  const top = taskTree(order, sessions, (session, parentId) =>
    agents.has(session.id) || (!session.parentSessionId && (agents.has(parentId) || folders[session.id] !== folders[parentId])));
  const result: SidebarTasks = { agents: [], topics: {}, later: [], pinned: [], tasks: [] };
  // 总管和话题保持原顺序。
  const others = top.filter((node) => {
    const topicOf = sessions[node.id]?.topicOf;
    if (topicOf) (result.topics[topicOf] ??= []).push(node);
    else if (agents.has(node.id)) result.agents.push(node);
    else return true;
    return false;
  });
  for (const node of byRecent(others, activeAt)) {
    if (snoozed.has(node.id) && !includesTask(node, needs)) result.later.push(node);
    else if (pinOf(sessions[node.id])?.scope === "global") result.pinned.push(node);
    else result.tasks.push(node);
  }
  result.later.sort((a, b) => sessions[a.id]!.snoozedUntil! - sessions[b.id]!.snoozedUntil!);
  result.pinned = byPin(result.pinned, sessions);
  return result;
}

/** 一台电脑上的任务：机器置顶、项目分组、没分组的项目，“无项目”在最后。elsewhere 是显示在稍后提醒和全局置顶里的。 */
export function groupTasks(projects: Project[], tasks: TaskNode[], sessions: Sessions, elsewhere: TaskNode[] = []): HostTasks {
  const folder = (key: string, project?: Project): TaskFolder => ({
    key, project, group: project && projects.find((item) => item.group && folderOf(projects, item) === project)?.group,
    pins: [], groups: [], tasks: [], moved: false,
  });
  const named = projects.filter((project) => project.kind !== "scratch" && folderOf(projects, project) === project)
    .map((project) => folder(project.id, project));
  const all = [...named, folder(OTHER), folder(SCRATCH)];
  const placeOf = ({ id }: TaskNode) => {
    const key = folderKey(projects, sessions[id]?.projectId);
    return all.find((item) => item.key === key)!;
  };
  const pins: TaskNode[] = [];
  for (const node of elsewhere) placeOf(node).moved = true;
  for (const node of tasks) {
    const place = placeOf(node);
    const session = sessions[node.id];
    const scope = pinOf(session)?.scope;
    if (scope === "device") {
      pins.push(node);
      place.moved = true;
    } else if (scope === "project") place.pins.push(node);
    else if (session?.group) {
      const { id } = session.group;
      const group = place.groups.find((item) => item.id === id);
      if (group) group.tasks.push(node);
      else place.groups.push({ id, tasks: [node] });
    } else place.tasks.push(node);
  }
  const result: HostTasks = { pins: byPin(pins, sessions), groups: [], folders: [] };
  for (const item of all) {
    if (!item.project && !item.pins.length && !item.groups.length && !item.tasks.length) continue;
    item.pins = byPin(item.pins, sessions);
    const { group } = item;
    const own = group && result.groups.find((entry) => entry.group.id === group.id);
    if (own) own.folders.push(item);
    else if (group) result.groups.push({ group, folders: [item] });
    else result.folders.push(item);
  }
  return result;
}

export interface ChatGroup {
  id: string;
  name: string;
  updatedAt: number;
  /** 名字不同、要改正的电脑。 */
  outdated: string[];
}

/** 现有的对话分组。各台电脑上的名字不同时，取最后改的。 */
export function chatGroups(sessions: { hostId: string; session?: Session }[]): ChatGroup[] {
  const groups = new Map<string, ChatGroup>();
  const members = sessions.flatMap(({ hostId, session }) => session?.group ? [{ hostId, ...session.group }] : []);
  for (const { id, name, updatedAt } of members) {
    const known = groups.get(id);
    if (!known || updatedAt > known.updatedAt) groups.set(id, { id, name, updatedAt, outdated: [] });
  }
  for (const { hostId, id, name } of members) {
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

/** 最近有活动的在前，子任务的活动也算父任务的。没有时间（0）的排在后面，保持原顺序。 */
export function byRecent(tasks: TaskNode[], activeAt: (id: string) => number): TaskNode[] {
  const latest = (node: TaskNode): number => Math.max(activeAt(node.id), ...node.children.map(latest));
  return tasks.map(({ id, children }) => ({ id, children: byRecent(children, activeAt) })).toSorted((a, b) => latest(b) - latest(a));
}

export interface NeedsYouRow {
  id: string;
  /** 有它时，这一行是总管，数量包括它自己和它派出的任务。 */
  count?: number;
}

/** 总管任务面板里等你决定的事：件数，以及涉及哪些任务。 */
export interface Board {
  count: number;
  sessions: ReadonlySet<string>;
}

/** 等你处理或刚出错的任务（见 needOf），子任务也算，等你的在前。总管面板列出的合并成一行，面板没列出的单独列。 */
export function needsYou(tasks: TaskNode[], needOf: (id: string) => "waiting" | "error" | undefined, boardOf: (id: string) => Board | undefined): NeedsYouRow[] {
  const rows: Record<"waiting" | "error", NeedsYouRow[]> = { waiting: [], error: [] };
  const visit = ({ id, children }: TaskNode, parent?: Board) => {
    const own = boardOf(id);
    const board = own ?? parent;
    if (own?.count) rows.waiting.push({ id, count: own.count });
    const need = needOf(id);
    // 派出的任务出错由总管处理，总管自己出错要用户处理。
    if (need && !(need === "waiting" ? board?.sessions.has(id) : parent)) rows[need].push({ id });
    for (const child of children) visit(child, board);
  };
  for (const task of tasks) visit(task);
  return [...rows.waiting, ...rows.error];
}
