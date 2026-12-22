import { ChevronRight, CircleAlert, Waypoints } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { superAgent } from "@/lib/plugins";
import { needsYou, type NeedsYouRow } from "@/lib/sidebar-groups";
import { toggleExpanded, useShell } from "@/state/shell";
import { selectRowStatus, sessionHost, useApp, useSlice } from "@/state/store";
import { TaskItem } from "./task-item";
import { useAllTasks, useNow } from "./use-tasks";

function FoldRow({ storeKey, icon, label, count, className, children }: {
  storeKey: string; icon: ReactNode; label: string; count?: string; className?: string; children: ReactNode;
}) {
  const open = useShell((state) => !!state.expanded[storeKey]);
  return (
    <>
      <button
        type="button" data-row aria-expanded={open} onClick={() => toggleExpanded(storeKey)}
        className={cn(
          "relative mb-0.5 flex h-7.5 w-full items-center gap-2 rounded-md pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0",
          className,
        )}
      >
        {icon}
        <span className="flex min-w-0 flex-1 gap-1"><span className="truncate">{label}</span>{count && <span className="shrink-0">{count}</span>}</span>
        <ChevronRight aria-hidden className={cn("size-3.5! text-fg-subtle transition-transform", open && "rotate-90")} />
      </button>
      {open && children}
    </>
  );
}

const tasksOf = (ids: string[], now: number) =>
  ids.map((id) => <TaskItem key={id} node={{ id, children: [] }} now={now} pinnable={false} />);

/** 总管派出的任务合成一行，点开看是哪几件。 */
function AgentRow({ id, tasks, now }: { id: string; tasks: string[]; now: number }) {
  const t = useT();
  const name = useSlice(id, (slice) => slice.session?.title) || t("app.superAgent");
  return (
    <li>
      <FoldRow
        storeKey={"needs:" + id} icon={<Waypoints aria-hidden className="text-fg-subtle" />} label={name}
        count={t("needs.agentCount", { count: tasks.length })} className="pl-[22px] text-fg-body hover:text-fg"
      >
        <ul>{tasksOf(tasks, now)}</ul>
      </FoldRow>
    </li>
  );
}

function Rows({ rows }: { rows: NeedsYouRow[] }) {
  const now = useNow();
  return <ul>{rows.map(({ id, tasks }) => tasks ? <AgentRow key={"agent:" + id} id={id} tasks={tasks} now={now} /> : tasksOf([id], now))}</ul>;
}

/** 等审批、提问和出错的任务，不分电脑。foldable 时只占一行，点开列出。没有时不显示。 */
export function NeedsYou({ foldable = false }: { foldable?: boolean }) {
  const t = useT();
  const tasks = useAllTasks();
  const order = useApp((state) => state.sessionOrder);
  const statuses = useApp(useShallow((state) => order.map((id) => selectRowStatus(state, id))));
  const agents = useApp(useShallow((state) =>
    order.filter((id) => superAgent(state.sessions[id]?.session?.plugins, sessionHost(state, id)?.plugins ?? []))));
  const rows = useMemo(() => {
    const status = new Map(order.map((id, index) => [id, statuses[index]!]));
    return needsYou(tasks, (id) => status.get(id)!, (id) => agents.includes(id));
  }, [tasks, order, statuses, agents]);
  const count = rows.reduce((sum, row) => sum + (row.tasks?.length ?? 1), 0);
  if (!count) return null;
  return (
    <section aria-label={t("needs.title")} className="mb-2">
      {foldable ? (
        <FoldRow storeKey="needs" icon={<CircleAlert aria-hidden />} label={t("needs.count", { count })} className="pl-1.5 font-medium text-status-waiting">
          <Rows rows={rows} />
        </FoldRow>
      ) : (
        <>
          <h3 className="flex h-7 items-center gap-1.5 px-2 text-xs font-normal text-status-waiting">
            {t("needs.title")}<span className="tabular-nums">{count}</span>
          </h3>
          <Rows rows={rows} />
        </>
      )}
    </section>
  );
}
