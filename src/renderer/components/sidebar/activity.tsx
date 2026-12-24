import { Waypoints } from "lucide-react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { rowFacts } from "@/lib/row-status";
import { byActivity, foldTasks, recentSince, type SidebarTasks, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, useShell } from "@/state/shell";
import { reminderOf, sessionOnline, useApp, useRowStatuses } from "@/state/store";
import { Agents } from "./agents";
import { useNeeds, WatchBoards } from "./needs-you";
import { HALF, STEP, X0 } from "./row";
import { MoreRow, placeText, TaskItem, TaskNeed, TaskPlace } from "./task-item";
import { useSessions, useShownOrder } from "./use-tasks";

const X = X0 + HALF;

function Section({ name, count, waiting = false, children }: { name: string; count?: number; waiting?: boolean; children: ReactNode }) {
  return (
    <section aria-label={name}>
      <h3 className={cn("flex h-6.5 items-center gap-1 px-2 text-xs font-medium", waiting ? "text-status-waiting" : "text-fg-subtle")}>
        {name}{count !== undefined && <span className="tabular-nums">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

/** 单行，行尾写在哪里，电脑离线时置灰。 */
export function BriefTask({ node, time = false, ...rest }: { node: TaskNode; time?: boolean; busy?: boolean; organize?: boolean }) {
  const place = useApp((state) => placeText(state, node.id));
  const offline = useApp((state) => !sessionOnline(state, node.id));
  return <TaskItem node={node} x={X} note={place} time={time} dim={offline} {...rest} />;
}

/** 有新结果或提醒到期的写两行。 */
function ReviewTask({ node }: { node: TaskNode }) {
  const t = useT();
  const due = useApp((state) => reminderOf(state, node.id) === "due");
  const place = useApp((state) => placeText(state, node.id));
  const offline = useApp((state) => !sessionOnline(state, node.id));
  return (
    <TaskItem
      node={node} x={X} time={false} dim={offline}
      detail={due ? <span className="truncate">{t("activity.due")} · {place}</span> : <TaskPlace id={node.id} />}
    />
  );
}

/** 只先列几条，正打开的始终显示。 */
function Running({ tasks }: { tasks: TaskNode[] }) {
  const selectedId = useApp((state) => state.selectedId);
  const all = useShell((state) => !!state.expanded.running);
  const { visible, hidden } = foldTasks(tasks, new Set(selectedId ? [selectedId] : []));
  return (
    <>
      <ul>{(all ? tasks : visible).map((node) => <BriefTask key={node.id} node={node} busy />)}</ul>
      {hidden > 0 && <MoreRow x={X + STEP} open={all} hidden={hidden} onToggle={() => toggleExpanded("running")} />}
    </>
  );
}

/** 活动视图的分区，见 byActivity。 */
export function useActivity(tasks: SidebarTasks) {
  const order = useShownOrder();
  const sessions = useSessions(order);
  const { agents: boards, each, count } = useNeeds();
  const statuses = useRowStatuses(order);
  const sending = useApp(useShallow((state) => order.map((id) => state.sessions[id]!.sending)));
  const due = useApp(useShallow((state) => order.filter((id) => reminderOf(state, id) === "due")));
  const ended = useApp(useShallow((state) => order.filter((id) => {
    const slice = state.sessions[id]!;
    return state.reviewing === id || rowFacts(slice, state.hosts[slice.hostId]?.readSeq[id] ?? 0, false).unread;
  })));
  const times = useApp(useShallow((state) => order.map((id) => activeAt(state.sessions[id]!))));
  const range = useShell((state) => state.recentRange);
  const since = useApp((state) => recentSince(range, state.now));
  const at = new Map(order.map((id, index) => [id, times[index]!]));
  const busy = new Set(order.filter((_, index) => sending[index] || ["waiting", "running", "background"].includes(statuses[index]!)));
  return {
    boards, count, notes: new Map(each.map(({ id, note }) => [id, note])),
    places: byActivity(tasks, sessions, { needs: each.map(({ id }) => id), due: new Set(due), unread: new Set(ended), busy, since, activeAt: (id) => at.get(id)! }),
  };
}

/** 活动视图的列表：总管、需要你、置顶、待查看、运行中、最近。稍后提醒和更早在底部。 */
export function Activity({ tasks, boards, count, notes, places }: { tasks: SidebarTasks } & ReturnType<typeof useActivity>) {
  const t = useT();
  const range = useShell((state) => state.recentRange);
  const { needs, pinned, review, running, recent, earlier, dispatched } = places;
  const top = new Set([...tasks.pinned, ...tasks.tasks].map(({ id }) => id));
  const agents = new Set(tasks.agents.map(({ id }) => id));
  const empty = !agents.size && !needs.length && !pinned.length && !tasks.later.length && ![review, running, recent, earlier].some((list) => list.length);
  return (
    <>
      <WatchBoards agents={boards} />
      <div className="flex flex-col gap-3.5">
        {agents.size > 0 && <Section name={t("app.superAgent")}><Agents agents={tasks.agents} topics={tasks.topics} dispatched={dispatched} x={X} /></Section>}
        {needs.length > 0 && (
          <Section name={t("needs.title")} count={count} waiting>
            <ul>{needs.map((node) => (
              <TaskItem
                key={node.id} node={node} x={X} organize={top.has(node.id)} time={false} detail={<TaskNeed id={node.id} note={notes.get(node.id)} />}
                icon={agents.has(node.id) ? <Waypoints aria-hidden className="size-3.5" /> : undefined}
              />
            ))}</ul>
          </Section>
        )}
        {pinned.length > 0 && <Section name={t("sidebar.pinned")}><ul>{pinned.map((node) => <BriefTask key={node.id} node={node} time />)}</ul></Section>}
        {review.length > 0 && <Section name={t("activity.review")}><ul>{review.map((node) => <ReviewTask key={node.id} node={node} />)}</ul></Section>}
        {running.length > 0 && <Section name={t("activity.running")} count={running.length}><Running tasks={running} /></Section>}
        {recent.length > 0 && <Section name={t(`activity.range.${range}`)}><ul>{recent.map((node) => <BriefTask key={node.id} node={node} />)}</ul></Section>}
        {empty && <p className="px-2 pt-1 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
      </div>
    </>
  );
}
