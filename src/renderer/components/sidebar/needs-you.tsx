import { ChevronRight, CircleAlert, Waypoints } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { superAgent } from "@/lib/plugins";
import { needsYou, type NeedsYouRow } from "@/lib/sidebar-groups";
import { openAgent } from "@/state/panels";
import { toggleExpanded, useShell } from "@/state/shell";
import { selectNeed, sessionHost, useApp, useSlice } from "@/state/store";
import { TaskItem } from "./task-item";
import { useAllTasks, useNow } from "./use-tasks";

const rowClass = "relative mb-0.5 flex h-7.5 w-full items-center gap-2 rounded-md pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0";

function FoldRow({ storeKey, icon, label, className, children }: {
  storeKey: string; icon: ReactNode; label: string; className?: string; children: ReactNode;
}) {
  const open = useShell((state) => !!state.expanded[storeKey]);
  return (
    <>
      <button
        type="button" data-row aria-expanded={open} onClick={() => toggleExpanded(storeKey)}
        className={cn(rowClass, className)}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight aria-hidden className={cn("size-3.5! text-fg-subtle transition-transform", open && "rotate-90")} />
      </button>
      {open && children}
    </>
  );
}

/** 总管和它派出的任务合成一行，点开这个总管和它的任务面板。 */
function AgentRow({ id, count }: { id: string; count: number }) {
  const t = useT();
  const name = useSlice(id, (slice) => slice.session?.title) || t("app.superAgent");
  const selected = useApp((state) => state.selectedId === id);
  return (
    <li>
      <button
        type="button" data-row aria-current={selected || undefined} onClick={() => openAgent(id)}
        className={cn(rowClass, "pl-[22px]", selected ? "bg-selected text-fg" : "text-fg-body hover:text-fg")}
      >
        <Waypoints aria-hidden className="text-fg-subtle" />
        <span className="flex min-w-0 flex-1 gap-1"><span className="truncate">{name}</span><span className="shrink-0">{t("needs.agentCount", { count })}</span></span>
      </button>
    </li>
  );
}

function Rows({ rows }: { rows: NeedsYouRow[] }) {
  const now = useNow();
  return <ul>{rows.map(({ id, count }) => count
    ? <AgentRow key={id} id={id} count={count} /> : <TaskItem key={id} node={{ id, children: [] }} now={now} pinnable={false} />)}</ul>;
}

/** 等审批、提问和出错还没看过的任务，不分电脑。foldable 时只占一行，点开列出。没有时不显示。 */
export function NeedsYou({ foldable = false }: { foldable?: boolean }) {
  const t = useT();
  const tasks = useAllTasks();
  const order = useApp((state) => state.sessionOrder);
  const needs = useApp(useShallow((state) => order.map((id) => selectNeed(state, id))));
  const agents = useApp(useShallow((state) =>
    order.filter((id) => superAgent(state.sessions[id]?.session?.plugins, sessionHost(state, id)?.plugins ?? []))));
  const rows = useMemo(() => {
    const need = new Map(order.map((id, index) => [id, needs[index]]));
    return needsYou(tasks, (id) => need.get(id), (id) => agents.includes(id));
  }, [tasks, order, needs, agents]);
  const count = rows.reduce((sum, row) => sum + (row.count ?? 1), 0);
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
