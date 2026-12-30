import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "@/components/ui/tooltip";
import { markSessionsRead } from "@/state/actions";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { byActivity, foldTasks, recentSince, type SidebarTasks, type TaskNode } from "@/lib/sidebar-groups";
import { toggleExpanded, useShell } from "@/state/shell";
import { hasUnreadReply, reminderOf, useApp, useRowStatuses } from "@/state/store";
import { TALL_X } from "./row";
import { TallTask } from "./tall-task";
import { MoreRow } from "./task-item";
import { chatActiveAt, selectedChat } from "@/state/subagents";
import { useShownOrder } from "./use-tasks";

function Section({ name, count, waiting = false, action, children }: { name: string; count?: number; waiting?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={name}>
      <div className="flex h-7 items-center px-2 text-meta">
        <h3 className={cn("flex items-center gap-1 font-semibold", waiting ? "text-status-waiting" : "text-fg-muted")}>
          {name}{count !== undefined && <span className="tabular-nums">{count}</span>}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** 只先列几条，正打开的始终显示。 */
function Running({ tasks }: { tasks: TaskNode[] }) {
  const selectedId = useApp(selectedChat);
  const all = useShell((state) => !!state.expanded.running);
  const { visible, hidden } = foldTasks(tasks, new Set(selectedId ? [selectedId] : []));
  return (
    <>
      <ul>{(all ? tasks : visible).map((node) => <TallTask key={node.id} node={node} busy />)}</ul>
      {hidden > 0 && <MoreRow x={TALL_X} open={all} hidden={hidden} onToggle={() => toggleExpanded("running")} />}
    </>
  );
}

/** 状态视图的分区，见 byActivity。needs 是需要用户处理的，不含总管。 */
export function useActivity(tasks: SidebarTasks, needs: string[]) {
  const order = useShownOrder();
  const statuses = useRowStatuses(order);
  const sending = useApp(useShallow((state) => order.map((id) => state.sessions[id]!.sending)));
  const due = useApp(useShallow((state) => order.filter((id) => reminderOf(state, id) === "due")));
  const ended = useApp(useShallow((state) => order.filter((id) => {
    if (state.reviewing !== id) return hasUnreadReply(state, id);
    // 看过的留到切走，再次发送时立即移出。
    const slice = state.sessions[id]!;
    return slice.activeTurnId === undefined && !slice.sending;
  })));
  const times = useApp(useShallow((state) => order.map((id) => chatActiveAt(state, id))));
  const range = useShell((state) => state.recentRange);
  const since = useApp((state) => recentSince(range, state.now));
  const at = new Map(order.map((id, index) => [id, times[index]!]));
  const busy = new Set(order.filter((_, index) => sending[index] || ["waiting", "running", "background"].includes(statuses[index]!)));
  return byActivity(tasks, { needs, due: new Set(due), unread: new Set(ended), busy, since, activeAt: (id) => at.get(id)! });
}

/** 状态视图的列表：需要你、置顶、待查看、运行中、最近。Domo 在上面，稍后提醒和更早在底部。 */
export function Activity({ tasks, places }: { tasks: SidebarTasks; places: ReturnType<typeof useActivity> }) {
  const t = useT();
  const range = useShell((state) => state.recentRange);
  const { needs, pinned, review, running, recent, earlier } = places;
  const top = new Set([...tasks.pinned, ...tasks.tasks, ...tasks.dispatched].map(({ id }) => id));
  const empty = ![tasks.agents, tasks.later, needs, pinned, review, running, recent, earlier].some((list) => list.length);
  return (
    <div className="flex flex-col gap-2">
      {needs.length > 0 && (
        <Section name={t("needs.title")} count={needs.length} waiting>
          <ul>{needs.map((node) => <TallTask key={node.id} node={node} organize={top.has(node.id)} />)}</ul>
        </Section>
      )}
      {pinned.length > 0 && <Section name={t("sidebar.pinned")}><ul>{pinned.map((node) => <TallTask key={node.id} node={node} pin />)}</ul></Section>}
      {review.length > 0 && (
        <Section name={t("activity.review")} action={
          <Tooltip content={t("activity.markAllRead")}>
            <button
              type="button" aria-label={t("activity.markAllRead")} onClick={() => void markSessionsRead(review)}
              className="ml-auto h-6 rounded-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus"
            >
              {t("activity.readAll")}
            </button>
          </Tooltip>
        }>
          <ul>{review.map((node) => <TallTask key={node.id} node={node} />)}</ul>
        </Section>
      )}
      {running.length > 0 && <Section name={t("activity.running")} count={running.length}><Running tasks={running} /></Section>}
      {recent.length > 0 && <Section name={t(`activity.range.${range}`)}><ul>{recent.map((node) => <TallTask key={node.id} node={node} />)}</ul></Section>}
      {empty && <p className="px-2 pt-1 text-ui text-fg-subtle">{t("sidebar.empty")}</p>}
    </div>
  );
}
