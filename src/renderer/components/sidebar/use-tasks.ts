import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { mostUrgent } from "@/lib/row-status";
import { agentsIn, folderKey, idsOf, sortTasks, taskTree, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { groupKey, useShownHosts } from "@/state/shell";
import { isSuperAgent, reminderOf, selectNeed, useApp, useRowStatuses } from "@/state/store";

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

/** 显示的电脑上的任务，归到总管、话题、稍后提醒、全局置顶和其余，见 sortTasks。 */
export function useSidebarTasks() {
  const order = useShownOrder();
  const shown = useShownHosts();
  const sessions = useSessions(order);
  const hostIds = useApp(useShallow((state) => order.map((id) => state.sessions[id]!.hostId)));
  const projects = useApp(useShallow((state) => Object.fromEntries(shown.map((id) => [id, state.hosts[id]?.projects]))));
  const agents = useApp(useShallow((state) => order.filter((id) => isSuperAgent(state, id))));
  const snoozed = useApp(useShallow((state) => order.filter((id) => reminderOf(state, id) === "later")));
  const needs = useApp(useShallow((state) => order.filter((id) => selectNeed(state, id))));
  const times = useApp(useShallow((state) => order.map((id) => activeAt(state.sessions[id]!))));
  return useMemo(() => {
    const at = new Map(order.map((id, index) => [id, times[index]!]));
    return sortTasks(order, sessions, {
      agents: agentsIn(order, sessions, (id) => agents.includes(id)),
      folders: Object.fromEntries(order.map((id, index) => {
        const hostId = hostIds[index]!;
        return [id, groupKey(hostId, folderKey(projects[hostId] ?? [], sessions[id]?.projectId))];
      })),
      snoozed: new Set(snoozed), needs: new Set(needs), activeAt: (id) => at.get(id)!,
    });
  }, [order, sessions, hostIds, projects, agents, snoozed, needs, times]);
}

/** 收起时行尾显示的状态：里面最要紧的。看过的出错不算。 */
export function useUrgent(nodes: TaskNode[]) {
  const ids = idsOf(nodes);
  const statuses = useRowStatuses(ids);
  const needs = useApp(useShallow((state) => ids.map((id) => selectNeed(state, id))));
  return mostUrgent(statuses.map((status, index) => status === "error" && needs[index] !== "error" ? "idle" : status));
}
