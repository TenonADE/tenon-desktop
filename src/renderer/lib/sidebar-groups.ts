// 侧栏的分组、父子层级和“再显示 N 个”。纯函数，不依赖 React。
import type { Project, Session } from "@tenonade/protocol";
import { superAgent } from "./plugins";

export interface TaskNode {
  id: string;
  children: TaskNode[];
}

export interface TaskGroup {
  /** 项目 ID；其余分组的键不会和项目 ID 冲突。 */
  key: string;
  kind: "agents" | "project" | "scratch" | "other";
  name?: string;
  tasks: TaskNode[];
}

/** 每个分组先显示这么多条。 */
export const VISIBLE = 5;

/** 子任务的父任务。跨机委派的父任务在另一台电脑上，不在当前列表里。 */
const parentOf = (session: Session) =>
  session.parentSessionId ?? (session.delegatedFrom?.peerId ? undefined : session.delegatedFrom?.sessionId);

/** 总管在最前，项目按原顺序，临时工作区的任务合并到“无项目”放在最后。父任务在列表里时，子任务归到它下面。 */
export function groupTasks(projects: Project[], order: string[], sessions: Record<string, Session | undefined>): TaskGroup[] {
  const nodes = new Map(order.map((id): [string, TaskNode] => [id, { id, children: [] }]));
  const agents: TaskGroup = { key: "\u0000agents", kind: "agents", tasks: [] };
  const scratch: TaskGroup = { key: "\u0000scratch", kind: "scratch", tasks: [] };
  const other: TaskGroup = { key: "\u0000other", kind: "other", tasks: [] };
  const named = projects.filter((project) => project.kind !== "scratch")
    .map((project): TaskGroup => ({ key: project.id, kind: "project", name: project.name, tasks: [] }));
  const byProject = new Map(projects.map((project) =>
    [project.id, project.kind === "scratch" ? scratch : named.find((group) => group.key === project.id)!]));
  for (const [id, node] of nodes) {
    const session = sessions[id];
    const parent = session && nodes.get(parentOf(session) ?? "");
    if (parent) parent.children.push(node);
    else if (superAgent(session?.plugins)) agents.tasks.push(node);
    else (byProject.get(session?.projectId ?? "") ?? other).tasks.push(node);
  }
  return [agents, ...named, other, scratch].filter((group) => group.kind === "project" || group.tasks.length > 0);
}

const some = (node: TaskNode, keep: Set<string>): boolean => keep.has(node.id) || node.children.some((child) => some(child, keep));

/** 超出 VISIBLE 的任务收起来，keep 里的（连同它的父任务）始终显示。能收起的不足 2 条时全部显示，hidden 为 0。 */
export function foldTasks(tasks: TaskNode[], keep: Set<string>): { visible: TaskNode[]; hidden: number } {
  const visible = tasks.filter((task, index) => index < VISIBLE || some(task, keep));
  const hidden = tasks.length - visible.length;
  return hidden >= 2 ? { visible, hidden } : { visible: tasks, hidden: 0 };
}
