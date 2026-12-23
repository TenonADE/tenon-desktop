import { ChevronRight, CircleAlert, Waypoints } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { watchPluginView } from "@/state/actions";
import { needsYou, type Board, type NeedsYouRow } from "@/lib/sidebar-groups";
import { boardOf, listContent, openAgent } from "@/state/panels";
import { toggleExpanded, useShell } from "@/state/shell";
import { selectNeed, useApp, useSlice } from "@/state/store";
import { TaskItem } from "./task-item";
import { useNow, useShownOrder, useTree } from "./use-tasks";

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
    ? <AgentRow key={"board:" + id} id={id} count={count} /> : <TaskItem key={id} node={{ id, children: [] }} now={now} pinnable={false} />)}</ul>;
}

/** 面板未展开时也订阅，和标题栏共用连接。 */
function WatchBoard({ id }: { id: string }) {
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const board = useApp(useShallow((state) => boardOf(state, id)));
  useEffect(() => {
    if (hostId && board) return watchPluginView(hostId, { pluginId: board.plugin.manifest.id, viewId: board.panel.id, sessionId: id });
  }, [hostId, board, id]);
  return null;
}

/** 等审批、提问和出错还没看过的任务。elsewhere 是没勾选显示的电脑各有几件。总管面板的内容由 NeedsYou 订阅。 */
export function useNeeds() {
  const order = useApp((state) => state.sessionOrder);
  const shown = useShownOrder();
  // 分开算：没勾选的电脑上的事即使由显示着的总管派出，也算在那台电脑上。
  const tasks = useTree(shown);
  const hidden = useTree(useMemo(() => order.filter((id) => !shown.includes(id)), [order, shown]));
  const needs = useApp(useShallow((state) => order.map((id) => selectNeed(state, id))));
  const agents = useApp(useShallow((state) => order.filter((id) => boardOf(state, id))));
  const contents = useApp(useShallow((state) => agents.map((id) => {
    const board = boardOf(state, id);
    return board && listContent(state, state.sessions[id]!.hostId, { pluginId: board.plugin.manifest.id, viewId: board.panel.id, sessionId: id });
  })));
  const [rows, others] = useMemo(() => {
    const need = new Map(order.map((id, index) => [id, needs[index]]));
    const boards = new Map(agents.flatMap((id, index): [string, Board][] => {
      const content = contents[index];
      return content ? [[id, {
        count: Number(content.badge ?? 0),
        sessions: new Set(content.items.flatMap(({ tone, link }) => tone === "waiting" && link?.type === "session" ? [link.sessionId] : [])),
      }]] : [];
    }));
    return [tasks, hidden].map((tree) => needsYou(tree, (id) => need.get(id), (id) => boards.get(id))) as [NeedsYouRow[], NeedsYouRow[]];
  }, [tasks, hidden, order, needs, agents, contents]);
  const elsewhere = useApp(useShallow((state) => {
    const counts: Record<string, number> = {};
    for (const { id, count = 1 } of others) {
      const hostId = state.sessions[id]?.hostId;
      if (hostId) counts[hostId] = (counts[hostId] ?? 0) + count;
    }
    return counts;
  }));
  return { agents, rows, count: rows.reduce((sum, row) => sum + (row.count ?? 1), 0), elsewhere };
}

/** foldable 时只占一行，点开列出。没有时不显示。 */
export function NeedsYou({ foldable }: { foldable: boolean }) {
  const t = useT();
  const { agents, rows, count } = useNeeds();
  const subscriptions = agents.map((id) => <WatchBoard key={id} id={id} />);
  return <>{subscriptions}{count > 0 && (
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
  )}</>;
}
