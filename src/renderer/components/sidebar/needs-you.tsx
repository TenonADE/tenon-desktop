import { WarningCircleIcon } from "@/components/ui/icons.gen";
import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { localized, useT } from "@/i18n";
import { watchPluginView } from "@/state/actions";
import { chatNeeds, needsYou, type BoardItem } from "@/lib/sidebar-groups";
import { boardOf, listContent } from "@/state/panels";
import { toggleExpanded, useShell } from "@/state/shell";
import { chatOf } from "@/state/subagents";
import { selectNeed, useApp } from "@/state/store";
import { HeadRow, X0 } from "./row";
import { TallTask } from "./tall-task";
import { useShownOrder, useTree } from "./use-tasks";

/** 面板未展开时也订阅，和标题栏共用连接。 */
function WatchBoard({ id }: { id: string }) {
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const board = useApp(useShallow((state) => boardOf(state, id)));
  useEffect(() => {
    if (hostId && board) return watchPluginView(hostId, { pluginId: board.plugin.manifest.id, viewId: board.panel.id, sessionId: id });
  }, [hostId, board, id]);
  return null;
}

/** 需要你的数量要从各总管的面板里取，侧栏负责订阅。 */
export const WatchBoards = ({ agents }: { agents: string[] }) => agents.map((id) => <WatchBoard key={id} id={id} />);

/** 等审批、提问和出错还没看过的任务，总管自己的也算，见 needsYou。elsewhere 是没勾选显示的电脑各有几件。 */
export function useNeeds() {
  const order = useApp((state) => state.sessionOrder);
  const shown = useShownOrder();
  // 分开算：没勾选的电脑上的事即使由显示着的总管派出，也算在那台电脑上。
  const tasks = useTree(shown);
  const hidden = useTree(useMemo(() => order.filter((id) => !shown.includes(id)), [order, shown]));
  const chats = useApp(useShallow((state) => order.map((id) => chatOf(state, id))));
  const needs = useApp(useShallow((state) => order.map((id) => selectNeed(state, id))));
  const boards = useApp(useShallow((state) => order.filter((id) => boardOf(state, id))));
  const contents = useApp(useShallow((state) => boards.map((id) => {
    const board = boardOf(state, id);
    return board && listContent(state, state.sessions[id]!.hostId, { pluginId: board.plugin.manifest.id, viewId: board.panel.id, sessionId: id });
  })));
  const [rows, others] = useMemo(() => {
    const need = new Map(order.map((id, index) => [id, needs[index]]));
    const needOf = (id: string) => need.get(id);
    const items = new Map(boards.flatMap((id, index): [string, BoardItem[]][] => {
      const content = contents[index];
      // 角标是等你决定的件数，它们排在最前。后面同样标成等待的是清单里对应的任务。
      return content ? [[id, content.items.filter(({ tone }) => tone === "waiting").slice(0, Number(content.badge ?? 0))
        .map(({ title, link }) => ({ text: localized(title), ...(link?.type === "session" && { sessionId: link.sessionId, itemId: link.itemId }) }))]] : [];
    }));
    const itemsOf = (id: string) => items.get(id);
    const owners = new Map(order.map((id, index) => [id, chats[index]!]));
    return [chatNeeds(needsYou(tasks, needOf, itemsOf), owners), chatNeeds(needsYou(hidden, needOf, itemsOf), owners)];
  }, [tasks, hidden, order, chats, needs, boards, contents]);
  const elsewhere = useApp(useShallow((state) => {
    const counts: Record<string, number> = {};
    for (const { id, count } of others) {
      const hostId = state.sessions[id]?.hostId;
      if (hostId) counts[hostId] = (counts[hostId] ?? 0) + count;
    }
    return counts;
  }));
  return { boards, rows, count: rows.reduce((sum, row) => sum + row.count, 0), elsewhere };
}

/** 按项目时只占一行，点开列出。没有时不显示。总管自身的请求只标在它那一行。 */
export function NeedsYou({ ids }: { ids: string[] }) {
  const t = useT();
  const open = useShell((state) => !!state.expanded.needs);
  if (!ids.length) return null;
  return (
    <section aria-label={t("needs.title")}>
      <HeadRow
        level="needs" x={X0} open={open} onToggle={() => toggleExpanded("needs")}
        icon={<WarningCircleIcon aria-hidden className="size-icon" />} name={t("needs.count", { count: ids.length })}
      />
      {open && <ul>{ids.map((id) => <TallTask key={id} node={{ id, children: [] }} organize={false} />)}</ul>}
    </section>
  );
}
