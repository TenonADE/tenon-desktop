// 侧栏的分组、父子层级、“再显示 N 个”、最近活动排序和“需要你”。纯函数，不依赖 React。
import type { PluginInfo, Project, Session } from "@tenonade/protocol";
import { superAgent } from "./plugins";

export interface TaskNode {
  id: string;
  children: TaskNode[];
}

export interface TaskGroup {
  /** 文件夹用代表它的项目 ID；其余分组的键不会和项目 ID 冲突。 */
  key: string;
  kind: "pinned" | "project" | "scratch" | "other";
  name?: string;
  tasks: TaskNode[];
  /** 这个项目的任务有的挪到了“置顶”。 */
  pinnedAway?: boolean;
}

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

/** 按原顺序排列的顶层任务。父任务在列表里时，子任务归到它下面。agents 里的总管始终在顶层，它派出的任务也在顶层，原生子助手仍归到它下面。 */
export function taskTree(order: string[], sessions: Record<string, Session | undefined>, agents: ReadonlySet<string> = new Set()): TaskNode[] {
  const nodes = new Map(order.map((id): [string, TaskNode] => [id, { id, children: [] }]));
  return [...nodes.values()].filter((node) => {
    const session = sessions[node.id];
    const parentId = session && parentOf(session);
    const top = agents.has(node.id) || (!session?.parentSessionId && agents.has(parentId ?? ""));
    const parent = top ? undefined : nodes.get(parentId ?? "");
    parent?.children.push(node);
    return !parent;
  });
}

/** 总管，以及话题所属的任务。解绑过的总管仍带着它的话题。 */
export const agentsIn = (order: string[], sessions: Record<string, Session | undefined>, isAgent: (id: string) => boolean): Set<string> =>
  new Set(order.flatMap((id) => sessions[id]?.topicOf ?? (isAgent(id) ? id : [])));

/** 代表项目所在文件夹的项目：同一仓库的几个工作树归到主工作树，没登记主工作树时归到第一个。 */
export function folderOf(projects: Project[], project: Project): Project {
  const { repository } = project;
  if (!repository) return project;
  const same = projects.filter((item) => item.repository?.id === repository.id);
  return same.find((item) => !item.repository!.worktree) ?? same[0] ?? project;
}

/** 一台电脑的分组，不含总管和话题：置顶在最前（不在原分组里重复），文件夹按项目原顺序，临时工作区的任务合并到“无项目”放在最后。 */
export function groupTasks(projects: Project[], order: string[], sessions: Record<string, Session | undefined>, plugins: PluginInfo[]): TaskGroup[] {
  const pinned: TaskGroup = { key: "\u0000pinned", kind: "pinned", tasks: [] };
  const scratch: TaskGroup = { key: "\u0000scratch", kind: "scratch", tasks: [] };
  const other: TaskGroup = { key: "\u0000other", kind: "other", tasks: [] };
  const named = projects.filter((project) => project.kind !== "scratch" && folderOf(projects, project) === project)
    .map((project): TaskGroup => ({ key: project.id, kind: "project", name: project.name, tasks: [] }));
  const agents = agentsIn(order, sessions, (id) => !!superAgent(sessions[id]?.plugins, plugins));
  for (const node of taskTree(order, sessions, agents)) {
    const session = sessions[node.id];
    if (agents.has(node.id) || session?.topicOf) continue;
    const project = projects.find((item) => item.id === session?.projectId);
    const group = !project ? other : project.kind === "scratch" ? scratch
      : named.find((item) => item.key === folderOf(projects, project).id)!;
    if (session?.pinned) {
      pinned.tasks.push(node);
      group.pinnedAway = true;
    } else group.tasks.push(node);
  }
  return [pinned, ...named, other, scratch].filter((group) => group.kind === "project" || group.tasks.length > 0);
}

const some = (node: TaskNode, keep: Set<string>): boolean => keep.has(node.id) || node.children.some((child) => some(child, keep));

/** 超出 VISIBLE 的任务收起来，keep 里的（连同它的父任务）始终显示。能收起的不足 2 条时全部显示，hidden 为 0。 */
export function foldTasks(tasks: TaskNode[], keep: Set<string>): { visible: TaskNode[]; hidden: number } {
  const visible = tasks.filter((task, index) => index < VISIBLE || some(task, keep));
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
