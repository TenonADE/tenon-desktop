import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { byRecent, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { NeedsYou } from "./needs-you";
import { TaskItem } from "./task-item";
import { useAllTasks, useNow } from "./use-tasks";

function Section({ name, tasks, now }: { name: string; tasks: TaskNode[]; now: number }) {
  if (!tasks.length) return null;
  return (
    <section aria-label={name} className="mb-2">
      <h3 className="flex h-7 items-center px-2 text-xs font-normal text-fg-subtle">{name}</h3>
      <ul>{tasks.map((task) => <TaskItem key={task.id} node={task} now={now} />)}</ul>
    </section>
  );
}

/** 所有电脑的对话，按最近活动排列。 */
export function AllTasks() {
  const t = useT();
  const now = useNow();
  const tasks = useAllTasks();
  const order = useApp((state) => state.sessionOrder);
  const times = useApp(useShallow((state) => order.map((id) => { const slice = state.sessions[id]; return slice ? activeAt(slice) : 0; })));
  const pinnedIds = useApp(useShallow((state) => order.filter((id) => state.sessions[id]?.session?.pinned)));
  const [pinned, others] = useMemo(() => {
    const at = new Map(order.map((id, index) => [id, times[index]!]));
    const recent = byRecent(tasks, (id) => at.get(id)!);
    return [recent.filter(({ id }) => pinnedIds.includes(id)), recent.filter(({ id }) => !pinnedIds.includes(id))];
  }, [tasks, order, times, pinnedIds]);
  return (
    <>
      <NeedsYou />
      <Section name={t("sidebar.pinned")} tasks={pinned} now={now} />
      <Section name={t("view.all")} tasks={others} now={now} />
      {order.length === 0 && <p className="px-2 pt-1 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
    </>
  );
}
