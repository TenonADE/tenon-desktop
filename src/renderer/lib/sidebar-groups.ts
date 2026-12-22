// 侧栏的分组、父子层级和“再显示 N 个”，以及按状态查看时的分组。纯函数，不依赖 React。
import type { PluginInfo, Project, Session } from "@tenonade/protocol";
import { superAgent } from "./plugins";
import type { RowStatus } from "./row-status";

export interface TaskNode {
  id: string;
  children: TaskNode[];
}

/** 顶层任务按性质归的类。 */
export type TaskKind = "agents" | "project" | "scratch" | "other";

export interface TaskGroup {
  /** 项目 ID；其余分组的键不会和项目 ID 冲突。 */
  key: string;
  kind: TaskKind | "pinned";
  name?: string;
  tasks: TaskNode[];
  /** 这个项目的任务有的挪到了“置顶”。 */
  pinnedAway?: boolean;
}

/** 每个分组先显示这么多条。 */
export const VISIBLE = 5;

/** 子任务的父任务。跨机委派的父任务在另一台电脑上，不在当前列表里。 */
const parentOf = (session: Session) =>
  session.parentSessionId ?? (session.delegatedFrom?.peerId ? undefined : session.delegatedFrom?.sessionId);

/** id 是不是 rootId 自己或它的下级。 */
export function withinTask(sessionOf: (id: string) => Session | undefined, id: string, rootId: string): boolean {
  for (let at: string | undefined = id; at;) {
    if (at === rootId) return true;
    const session = sessionOf(at);
    at = session && parentOf(session);
  }
  return false;
}

/** 按原顺序排列的顶层任务。父任务在列表里时，子任务归到它下面。 */
export function taskTree(order: string[], sessions: Record<string, Session | undefined>): TaskNode[] {
  const nodes = new Map(order.map((id): [string, TaskNode] => [id, { id, children: [] }]));
  return [...nodes.values()].filter((node) => {
    const session = sessions[node.id];
    const parent = session && nodes.get(parentOf(session) ?? "");
    parent?.children.push(node);
    return !parent;
  });
}

/** 顶层任务归到哪一类。 */
export function taskKind(session: Session | undefined, project: Project | undefined, plugins: PluginInfo[]): TaskKind {
  if (superAgent(session?.plugins, plugins)) return "agents";
  if (!project) return "other";
  return project.kind === "scratch" ? "scratch" : "project";
}

/** 置顶在最前（不在原分组里重复），其次总管，项目按原顺序，临时工作区的任务合并到“无项目”放在最后。 */
export function groupTasks(projects: Project[], order: string[], sessions: Record<string, Session | undefined>, plugins: PluginInfo[]): TaskGroup[] {
  const pinned: TaskGroup = { key: "\u0000pinned", kind: "pinned", tasks: [] };
  const agents: TaskGroup = { key: "\u0000agents", kind: "agents", tasks: [] };
  const scratch: TaskGroup = { key: "\u0000scratch", kind: "scratch", tasks: [] };
  const other: TaskGroup = { key: "\u0000other", kind: "other", tasks: [] };
  const named = projects.filter((project) => project.kind !== "scratch")
    .map((project): TaskGroup => ({ key: project.id, kind: "project", name: project.name, tasks: [] }));
  for (const node of taskTree(order, sessions)) {
    const session = sessions[node.id];
    const kind = taskKind(session, projects.find((project) => project.id === session?.projectId), plugins);
    const group = kind === "project" ? named.find((item) => item.key === session!.projectId)! : { agents, scratch, other }[kind];
    if (session?.pinned) {
      pinned.tasks.push(node);
      group.pinnedAway = true;
    } else group.tasks.push(node);
  }
  return [pinned, agents, ...named, other, scratch].filter((group) => group.kind === "project" || group.tasks.length > 0);
}

const some = (node: TaskNode, keep: Set<string>): boolean => keep.has(node.id) || node.children.some((child) => some(child, keep));

/** 超出 VISIBLE 的任务收起来，keep 里的（连同它的父任务）始终显示。能收起的不足 2 条时全部显示，hidden 为 0。 */
export function foldTasks(tasks: TaskNode[], keep: Set<string>): { visible: TaskNode[]; hidden: number } {
  const visible = tasks.filter((task, index) => index < VISIBLE || some(task, keep));
  const hidden = tasks.length - visible.length;
  return hidden >= 2 ? { visible, hidden } : { visible: tasks, hidden: 0 };
}

export type StatusGroupKey = "needsYou" | "newReplies" | "inProgress" | "finished";

export interface StatusCard {
  id: string;
  /** 自己和所有子孙，打开其中任何一个都算选中这张卡片。 */
  members: string[];
  /** 决定卡片在哪一组的任务：默认是自己，有更靠前的子孙时是那个子孙。 */
  lead: string;
}

/** 越小越靠前。同一组里“等你”先于“出错”，自己出错时也不会盖住等你处理的子任务。 */
const RANK: Record<RowStatus, number> = {
  waiting: 0, error: 1, unread: 2, running: 3, background: 3, starting: 3, idle: 4, interrupted: 4,
};
const RANK_GROUP: StatusGroupKey[] = ["needsYou", "needsYou", "newReplies", "inProgress", "finished"];

/** 每个顶层任务一张卡片，按自己和子孙里最靠前的状态分组，组内等你处理的在前，空的组不返回。 */
export function groupByStatus(tasks: TaskNode[], statusOf: (id: string) => RowStatus): { key: StatusGroupKey; cards: StatusCard[] }[] {
  const flatten = (node: TaskNode): string[] => [node.id, ...node.children.flatMap(flatten)];
  const rank = (id: string) => RANK[statusOf(id)];
  const cards = tasks.map((task): StatusCard => {
    const members = flatten(task);
    return { id: task.id, members, lead: members.reduce((best, id) => (rank(id) < rank(best) ? id : best)) };
  });
  return [...new Set(RANK_GROUP)]
    .map((key) => ({ key, cards: cards.filter((card) => RANK_GROUP[rank(card.lead)] === key).sort((a, b) => rank(a.lead) - rank(b.lead)) }))
    .filter((group) => group.cards.length > 0);
}
