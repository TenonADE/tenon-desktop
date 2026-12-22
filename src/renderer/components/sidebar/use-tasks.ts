import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { taskTree } from "@/lib/sidebar-groups";
import { useApp } from "@/state/store";

/** 所有电脑的任务。跨电脑交办的子任务也接在父任务下。 */
export function useAllTasks() {
  const order = useApp((state) => state.sessionOrder);
  const sessions = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  return useMemo(() => taskTree(order, Object.fromEntries(order.map((id, index) => [id, sessions[index]]))), [order, sessions]);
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
