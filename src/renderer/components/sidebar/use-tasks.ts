import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { mostUrgent } from "@/lib/row-status";
import { agentsIn, chatPlace, groupTasks, idsOf, sortTasks, taskTree, type SidebarTasks, type TaskNode } from "@/lib/sidebar-groups";
import { chatActiveAt } from "@/state/subagents";
import { useShownHosts } from "@/state/shell";
import { agentBehind, domoLastUserMessageAt, isSuperAgent, needSource, reminderOf, selectNeed, useApp, useRowStatuses } from "@/state/store";

/** 勾选显示的电脑上的任务。 */
export function useShownOrder(): string[] {
  const shown = useShownHosts();
  return useApp(useShallow((state) => state.sessionOrder.filter((id) => shown.includes(state.sessions[id]?.hostId ?? ""))));
}

export function useSessions(order: string[]) {
  const list = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  return useMemo(() => Object.fromEntries(order.map((id, index) => [id, list[index]])), [order, list]);
}

/** order 里的任务连同父子层级。跨电脑交办的子任务也接在父任务下。 */
export function useTree(order: string[]) {
  const sessions = useSessions(order);
  return useMemo(() => taskTree(order, sessions), [order, sessions]);
}

/** 显示的电脑和它们的项目，以及各个任务所在的文件夹。 */
function useFolders(order: string[], sessions: ReturnType<typeof useSessions>) {
  const shown = useShownHosts();
  const hostIds = useApp(useShallow((state) => order.map((id) => state.sessions[id]!.hostId)));
  const projects = useApp(useShallow((state) => shown.map((id) => state.hosts[id]?.projects)));
  return useMemo(() => {
    const hosts = shown.map((id, index) => ({ id, projects: projects[index] ?? [] }));
    const folders = Object.fromEntries(order.map((id, index) => {
      const hostId = hostIds[index]!;
      return [id, chatPlace(hostId, hosts.find((host) => host.id === hostId)!.projects, sessions[id]?.projectId).folder];
    }));
    return { hosts, folders };
  }, [order, sessions, shown, hostIds, projects]);
}

/** 按项目排列的位置，见 groupTasks。 */
export function useFolderTasks({ pinned, later, tasks }: SidebarTasks) {
  const order = useShownOrder();
  const sessions = useSessions(order);
  const { hosts, folders } = useFolders(order, sessions);
  return useMemo(() => groupTasks(hosts, { pinned, later, tasks }, sessions, folders), [hosts, pinned, later, tasks, sessions, folders]);
}

/** 显示的电脑上的任务，归到总管、话题、稍后提醒、全局置顶、总管派出的和其余，见 sortTasks。 */
export function useSidebarTasks() {
  const order = useShownOrder();
  const sessions = useSessions(order);
  const { folders } = useFolders(order, sessions);
  const agents = useApp(useShallow((state) => order.filter((id) => isSuperAgent(state, id))));
  const sent = useApp(useShallow((state) => agents.map(id => domoLastUserMessageAt(state, id))));
  const dispatched = useApp(useShallow((state) => order.filter((id) => agentBehind(state, id))));
  const snoozed = useApp(useShallow((state) => order.filter((id) => reminderOf(state, id) === "later")));
  const needs = useApp(useShallow((state) => order.filter((id) => selectNeed(state, needSource(state, id)))));
  const times = useApp(useShallow((state) => order.map((id) => chatActiveAt(state, id))));
  return useMemo(() => {
    const at = new Map(order.map((id, index) => [id, times[index]!]));
    const messages = new Map(agents.map((id, index) => [id, sent[index]]));
    return sortTasks(order, sessions, {
      agents: agentsIn(order, sessions, (id) => messages.has(id)), lastUserMessageAt: (id) => messages.get(id),
      dispatched: new Set(dispatched), folders, snoozed: new Set(snoozed), needs: new Set(needs), activeAt: (id) => at.get(id)!,
    });
  }, [order, sessions, folders, agents, sent, dispatched, snoozed, needs, times]);
}

/** 收起时行尾显示的状态：里面最要紧的。看过的出错不算。 */
export function useUrgent(nodes: TaskNode[]) {
  const ids = idsOf(nodes);
  const statuses = useRowStatuses(ids);
  const needs = useApp(useShallow((state) => ids.map((id) => selectNeed(state, id))));
  return mostUrgent(statuses.map((status, index) => status === "error" && needs[index] !== "error" ? "idle" : status));
}
