import { Waypoints } from "lucide-react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { rowFacts } from "@/lib/row-status";
import { byActivity, foldTasks, membersOf, recentSince, type SidebarTasks, type TaskBlocks, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, useShell } from "@/state/shell";
import { isScratch, LOCAL_HOST, reminderOf, sessionOnline, sessionProject, useApp, useRowStatuses } from "@/state/store";
import { Agents } from "./agents";
import { ChatGroup } from "./chat-group";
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

interface RowProps {
  node: TaskNode;
  x?: number;
  /** 行尾的文字，省略时写在哪里。 */
  note?: string;
  organize?: boolean;
  time?: boolean;
  busy?: boolean;
}

/** 单行，电脑离线时置灰。 */
export function BriefTask({ node, x = X, note, time = false, ...rest }: RowProps) {
  const place = useApp((state) => placeText(state, node.id));
  const offline = useApp((state) => !sessionOnline(state, node.id));
  return <TaskItem node={node} x={x} note={note ?? place} time={time} dim={offline} {...rest} />;
}

/** 有新结果或提醒到期的写两行，同组的其他成员写一行。 */
function ReviewTask({ node, x = X, note, unread, busy, ...rest }: RowProps & { unread: boolean }) {
  const t = useT();
  const due = useApp((state) => reminderOf(state, node.id) === "due");
  const place = useApp((state) => placeText(state, node.id));
  const offline = useApp((state) => !sessionOnline(state, node.id));
  if (!due && (busy || !unread)) return <BriefTask node={node} x={x} note={note} busy={busy} {...rest} />;
  return (
    <TaskItem
      node={node} x={x} note={note} time={false} dim={offline} busy={busy} {...rest}
      detail={due ? <span className="truncate">{t("activity.due")} · {place}</span> : <TaskPlace id={node.id} />}
    />
  );
}

/** 对话分组在前，没分组的在后。limit 为真时没分组的只先列几条。 */
export function Blocks({ blocks: { groups, tasks }, limit = false, renderRow }: { blocks: TaskBlocks; limit?: boolean; renderRow(props: RowProps): ReactNode }) {
  const selectedId = useApp((state) => state.selectedId);
  const all = useShell((state) => !limit || state.expanded.running);
  const { visible, hidden } = foldTasks(tasks, new Set(selectedId ? [selectedId] : []));
  return (
    <>
      {groups.map((group) => <Group key={group.id} {...group} renderRow={renderRow} />)}
      <ul>{(all ? tasks : visible).map((node) => renderRow({ node }))}</ul>
      {limit && hidden > 0 && <MoreRow x={X + STEP} open={!!all} hidden={hidden} onToggle={() => toggleExpanded("running")} />}
    </>
  );
}

function Group({ id, tasks, renderRow }: { id: string; tasks: TaskNode[]; renderRow(props: RowProps): ReactNode }) {
  // 新对话放在第一个在线成员所在的电脑和项目。
  const draft = useApp(useShallow((state) => {
    const first = (tasks.find((task) => sessionOnline(state, task.id)) ?? tasks[0]!).id;
    const project = sessionProject(state, first);
    return { hostId: state.sessions[first]!.hostId, projectId: isScratch(project) ? undefined : project?.id };
  }));
  return (
    <ChatGroup id={id} tasks={tasks} x={X} foldKey={`activity/group:${id}`} hostId={LOCAL_HOST} draft={draft} renderRow={(node, props) => renderRow({ node, ...props })} />
  );
}

/** 活动视图的分区，见 byActivity。unread 是跑完还没看过，或看过还没切走的。 */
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
  const unread = new Set(ended);
  const busy = new Set(order.filter((_, index) => sending[index] || ["waiting", "running", "background"].includes(statuses[index]!)));
  return {
    boards, count, unread, notes: new Map(each.map(({ id, note }) => [id, note])),
    places: byActivity(tasks, sessions, { needs: each.map(({ id }) => id), due: new Set(due), unread, busy, since, activeAt: (id) => at.get(id)! }),
  };
}

/** 活动视图的列表：总管、需要你、置顶、待查看、运行中、最近。稍后提醒和更早在底部。 */
export function Activity({ tasks, boards, count, notes, unread, places }: { tasks: SidebarTasks } & ReturnType<typeof useActivity>) {
  const t = useT();
  const range = useShell((state) => state.recentRange);
  const { needs, pinned, review, running, recent, earlier, busy, dispatched } = places;
  const top = new Set([...tasks.pinned, ...tasks.tasks].map(({ id }) => id));
  const agents = new Set(tasks.agents.map(({ id }) => id));
  const some = (blocks: TaskBlocks) => membersOf(blocks).length > 0;
  const empty = !agents.size && !needs.length && !pinned.length && !tasks.later.length && ![review, running, recent, earlier].some(some);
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
        {some(review) && (
          <Section name={t("activity.review")}>
            <Blocks blocks={review} renderRow={(props) => <ReviewTask key={props.node.id} {...props} busy={busy.has(props.node.id)} unread={unread.has(props.node.id)} />} />
          </Section>
        )}
        {some(running) && (
          <Section name={t("activity.running")} count={busy.size}>
            <Blocks blocks={running} limit renderRow={(props) => <BriefTask key={props.node.id} {...props} busy={busy.has(props.node.id)} />} />
          </Section>
        )}
        {some(recent) && (
          <Section name={t(`activity.range.${range}`)}>
            <Blocks blocks={recent} renderRow={(props) => <BriefTask key={props.node.id} {...props} />} />
          </Section>
        )}
        {empty && <p className="px-2 pt-1 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
      </div>
    </>
  );
}
