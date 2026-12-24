import { CircleAlert, Waypoints } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { watchPluginView } from "@/state/actions";
import { needsEach, needsYou, type Board, type NeedsYouRow } from "@/lib/sidebar-groups";
import { boardOf, listContent, openAgent } from "@/state/panels";
import { toggleExpanded, useShell } from "@/state/shell";
import { selectNeed, useApp, useSlice } from "@/state/store";
import { HALF, HeadRow, iconSlot, X0 } from "./row";
import { TaskItem, TaskNeed } from "./task-item";
import { useShownOrder, useTree } from "./use-tasks";

/** 总管和它派出的任务合成一行，点开这个总管和它的任务面板。 */
function AgentRow({ id, count }: { id: string; count: number }) {
  const t = useT();
  const name = useSlice(id, (slice) => slice.session?.title) || t("app.superAgent");
  const selected = useApp((state) => state.selectedId === id);
  return (
    <li>
      <button
        type="button" data-row aria-current={selected || undefined} onClick={() => openAgent(id)}
        style={{ paddingLeft: X0 + HALF }}
        className={cn("mb-px flex h-7.5 w-full items-center rounded-md pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset", selected ? "bg-selected text-fg" : "text-fg-body hover:text-fg")}
      >
        <span className={cn(iconSlot, "text-fg-subtle")}><Waypoints aria-hidden className="size-3.5" /></span>
        <span className="flex min-w-0 flex-1 gap-1"><span className="truncate">{name}</span><span className="shrink-0">{t("needs.agentCount", { count })}</span></span>
      </button>
    </li>
  );
}

function Rows({ rows }: { rows: NeedsYouRow[] }) {
  return <ul>{rows.map(({ id, count }) => count
    ? <AgentRow key={"board:" + id} id={id} count={count} /> : <TaskItem key={id} node={{ id, children: [] }} x={X0 + HALF} organize={false} detail={<TaskNeed id={id} />} time={false} />)}</ul>;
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

/** 需要你的数量要从各总管的面板里取，列出“需要你”的地方负责订阅。 */
export const WatchBoards = ({ agents }: { agents: string[] }) => agents.map((id) => <WatchBoard key={id} id={id} />);

/** 等审批、提问和出错还没看过的任务。rows 按总管合并，each 逐个列出。elsewhere 是没勾选显示的电脑各有几件。 */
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
  const [rows, others, each] = useMemo(() => {
    const need = new Map(order.map((id, index) => [id, needs[index]]));
    const needOf = (id: string) => need.get(id);
    const boards = new Map(agents.flatMap((id, index): [string, Board][] => {
      const content = contents[index];
      return content ? [[id, {
        count: Number(content.badge ?? 0),
        items: content.items.filter(({ tone }) => tone === "waiting")
          .map(({ title, link }) => ({ text: localized(title), sessionId: link?.type === "session" ? link.sessionId : undefined })),
      }]] : [];
    }));
    const boardFor = (id: string) => boards.get(id);
    return [needsYou(tasks, needOf, boardFor), needsYou(hidden, needOf, boardFor), needsEach(tasks, needOf, boardFor)];
  }, [tasks, hidden, order, needs, agents, contents]);
  const elsewhere = useApp(useShallow((state) => {
    const counts: Record<string, number> = {};
    for (const { id, count = 1 } of others) {
      const hostId = state.sessions[id]?.hostId;
      if (hostId) counts[hostId] = (counts[hostId] ?? 0) + count;
    }
    return counts;
  }));
  return { agents, rows, each, count: rows.reduce((sum, row) => sum + (row.count ?? 1), 0), elsewhere };
}

/** 按文件夹时只占一行，点开列出。没有时不显示。 */
export function NeedsYou() {
  const t = useT();
  const { agents, rows, count } = useNeeds();
  const open = useShell((state) => !!state.expanded.needs);
  return (
    <>
      <WatchBoards agents={agents} />
      {count > 0 && (
        <section aria-label={t("needs.title")}>
          <HeadRow
            level="needs" x={X0} open={open} onToggle={() => toggleExpanded("needs")}
            icon={<CircleAlert aria-hidden className="size-3.5" />} name={t("needs.count", { count })}
          />
          {open && <Rows rows={rows} />}
        </section>
      )}
    </>
  );
}
