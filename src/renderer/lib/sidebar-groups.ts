// 侧栏的归类、父子层级、分组、活动视图的分区、“再显示 N 个”、最近活动排序和“需要你”。纯函数，不依赖 React。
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

/** 对话分组排在没分组的前面。 */
export interface TaskBlocks {
  groups: { id: string; tasks: TaskNode[] }[];
  tasks: TaskNode[];
}

export interface TaskFolder extends TaskBlocks {
  /** 代表这个文件夹的项目 ID，或 SCRATCH、OTHER。 */
  key: string;
  project?: Project;
  /** 所属的项目分组。 */
  group?: Group;
  pins: TaskNode[];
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

function splitGroups(nodes: TaskNode[], sessions: Sessions): TaskBlocks {
  const groups = Map.groupBy(nodes, ({ id }) => sessions[id]?.group?.id);
  const tasks = groups.get(undefined) ?? [];
  return { groups: [...groups].flatMap(([id, members]) => id === undefined ? [] : { id, tasks: members }), tasks };
}

/** 对话分组和没分组的里面的全部顶层对话。 */
export const membersOf = ({ groups, tasks }: TaskBlocks): TaskNode[] => [...groups.flatMap((group) => group.tasks), ...tasks];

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
    const scope = pinOf(sessions[node.id])?.scope;
    if (scope === "device") {
      pins.push(node);
      place.moved = true;
    } else if (scope === "project") place.pins.push(node);
    else place.tasks.push(node);
  }
  const result: HostTasks = { pins: byPin(pins, sessions), groups: [], folders: [] };
  for (const item of all) {
    if (!item.project && !item.pins.length && !item.tasks.length) continue;
    Object.assign(item, splitGroups(item.tasks, sessions));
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

/** 越靠前越优先，对话分组放在成员中最靠前的分区。 */
const PLACES = ["review", "running", "recent", "earlier"] as const;
type Place = (typeof PLACES)[number];

/** 活动视图的分区。总管、话题和稍后提醒见 SidebarTasks。 */
export interface Activity extends Record<Place, TaskBlocks> {
  /** 需要用户处理的子任务也单独列出，不再留在父任务下。 */
  needs: TaskNode[];
  pinned: TaskNode[];
  /** 正在跑或有后台工作的顶层对话。同组的其他成员也会在“运行中”。 */
  busy: ReadonlySet<string>;
  /** 总管 ID → 它派出的、没有单独列出的任务。 */
  dispatched: Record<string, TaskNode[]>;
}

/** 每个顶层对话归入第一个符合的分区。总管派出的只在需要处理、已置顶或提醒到期时列出。 */
export function byActivity({ agents, pinned, tasks }: Pick<SidebarTasks, "agents" | "pinned" | "tasks">, sessions: Sessions, { needs, due, unread, busy, since, activeAt }: {
  /** 需要用户处理的，总管和话题也算。 */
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
    if (due.has(task.id)) return "review";
    if (includesTask(task, busy)) return "running";
    if (unread.has(task.id)) return "review";
    return latest(task, activeAt) >= since ? "recent" : "earlier";
  };

  const bosses = new Set(agents.map(({ id }) => id));
  const dispatched: Activity["dispatched"] = {};
  const listed: { node: TaskNode; own: Place; group?: string }[] = [];
  for (const task of tasks) {
    const [node] = take([task]);
    if (!node) continue;
    const { delegatedFrom, group } = sessions[task.id] ?? {};
    if (delegatedFrom && bosses.has(delegatedFrom.sessionId) && !due.has(task.id)) (dispatched[delegatedFrom.sessionId] ??= []).push(node);
    else listed.push({ node, own: placeOf(task), group: group?.id });
  }
  const placed = Map.groupBy(listed, ({ own, group }) =>
    group === undefined ? own : PLACES.find((place) => listed.some((item) => item.group === group && item.own === place))!);
  const blocks = (place: Place) => splitGroups(placed.get(place)?.map(({ node }) => node) ?? [], sessions);
  return {
    pinned: take(pinned),
    // 到这里子任务也取完了。
    needs: [...asked.values()].sort((a, b) => latest(b, activeAt) - latest(a, activeAt)),
    review: blocks("review"), running: blocks("running"), recent: blocks("recent"), earlier: blocks("earlier"),
    busy: new Set(listed.flatMap(({ node, own }) => own === "running" ? node.id : [])), dispatched,
  };
}

export interface NeedsYouRow {
  id: string;
  /** 有它时，这一行是总管，数量包括它自己和它派出的任务。 */
  count?: number;
}

/** 总管任务面板里等你决定的事：件数，以及每件写的是什么、在哪个任务里。 */
export interface Board {
  count: number;
  items: { text: string; sessionId?: string }[];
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
    if (need && !(need === "waiting" ? board?.items.some(({ sessionId }) => sessionId === id) : parent)) rows[need].push({ id });
    for (const child of children) visit(child, board);
  };
  for (const task of tasks) visit(task);
  return [...rows.waiting, ...rows.error];
}

/** 和 needsYou 是同样的事，不合并：各任务单独列出，面板上其余的决定归总管自己，note 是要决定什么。 */
export function needsEach(tasks: TaskNode[], needOf: (id: string) => "waiting" | "error" | undefined, boardOf: (id: string) => Board | undefined): { id: string; note?: string }[] {
  const waiting = new Set(idsOf(tasks).filter((id) => needOf(id) === "waiting"));
  const visit = ({ id, children }: TaskNode, managed: boolean): { id: string; note?: string }[] => {
    const board = boardOf(id);
    const need = needOf(id);
    const note = board?.items.find(({ sessionId }) => sessionId === undefined || !waiting.has(sessionId))?.text;
    const own = need === "waiting" || (need && !managed) ? [{ id }] : note !== undefined ? [{ id, note }] : [];
    return [...own, ...children.flatMap((child) => visit(child, managed || !!board))];
  };
  return tasks.flatMap((task) => visit(task, false));
}
