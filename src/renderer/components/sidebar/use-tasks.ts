import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { agentsIn, taskTree, type TaskNode } from "@/lib/sidebar-groups";
import { useShownHosts } from "@/state/shell";
import { isSuperAgent, useApp } from "@/state/store";

/** 勾选显示的电脑上的任务。 */
export function useShownOrder(): string[] {
  const shown = useShownHosts();
  return useApp(useShallow((state) => state.sessionOrder.filter((id) => shown.includes(state.sessions[id]?.hostId ?? ""))));
}

function useSessions(order: string[]) {
  const list = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  return useMemo(() => Object.fromEntries(order.map((id, index) => [id, list[index]])), [order, list]);
}

/** order 里的任务连同父子层级。跨电脑交办的子任务也接在父任务下。 */
export function useTree(order: string[]) {
  const sessions = useSessions(order);
  return useMemo(() => taskTree(order, sessions), [order, sessions]);
}

/** 显示的电脑上的顶层任务，总管、话题和其他任务分开。话题按所属的总管归组。总管派出的算其他任务。 */
export function useTopTasks() {
  const order = useShownOrder();
  const sessions = useSessions(order);
  const agentIds = useApp(useShallow((state) => order.filter((id) => isSuperAgent(state, id))));
  return useMemo(() => {
    const ids = agentsIn(order, sessions, (id) => agentIds.includes(id));
    const topics: Record<string, TaskNode[]> = {};
    const top = taskTree(order, sessions, ids).filter((node) => {
      const owner = sessions[node.id]?.topicOf;
      if (owner) (topics[owner] ??= []).push(node);
      return !owner;
    });
    return { agents: top.filter(({ id }) => ids.has(id)), topics, tasks: top.filter(({ id }) => !ids.has(id)) };
  }, [order, sessions, agentIds]);
}

/** 每分钟更新一次的当前时间，给相对时间用。 */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
