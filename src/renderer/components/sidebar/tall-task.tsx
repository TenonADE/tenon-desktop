// 两行的对话：状态视图、“需要你”、稍后提醒和更早用，首页的“接着做”用它的文字部分。
import { PushPinIcon } from "@/components/ui/icons.gen";
import { useContext, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { DomoAvatar } from "@/components/domo-avatar";
import { TaskAvatar } from "@/components/project-avatar";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import type { TaskNode } from "@/lib/sidebar-groups";
import { toggleExpanded, useShell } from "@/state/shell";
import { agentBehind, childRequestKey, dispatchedBy, needSource, needText, pendingCount, reminderOf, selectNeed, sessionBranch, sessionHost, sessionOnline, titleOf, useApp, useRowStatus, useSessionAvatar } from "@/state/store";
import { selectedChat } from "@/state/subagents";
import { Fold, Folded } from "./fold";
import { rowEnd, TALL_X, X0, yieldToActions } from "./row";
import { StatusSlot } from "./status-slot";
import { TaskActions } from "./task-actions";
import { folderName, FoldArrow, TaskItem, Time } from "./task-item";
import { useCacheDimmed } from "./task-cache";
import { TaskTrigger } from "./task-trigger";

export const Dot = () => <span aria-hidden className="shrink-0 px-1">·</span>;

/** 项目、分支、电脑名和电脑的 ID。 */
export const usePlaceOf = (id: string) => useApp(useShallow((state) =>
  [folderName(state, id), sessionBranch(state, id), sessionHost(state, id)?.name, state.sessions[id]?.hostId] as const));

/** 项目、分支、电脑。放不下时先缩短分支，再截项目和电脑名。 */
function Place({ id, children }: { id: string; children?: ReactNode }) {
  const [project, branch, host, hostId] = usePlaceOf(id);
  return (
    <span title={[project, branch, host].filter(Boolean).join(" · ")} className="flex min-w-0 items-center">
      {children ?? (
        <>
          <span className="min-w-8 truncate">{project}</span>
          {branch && <><Dot /><span className="min-w-6 shrink-[9999] truncate">{branch}</span></>}
        </>
      )}
      <Dot /><HostIcon hostId={hostId} className="mr-1 size-icon-sm text-meta" /><span className="min-w-6 truncate">{host}</span>
      <LocalMark hostId={hostId} className="ml-1" />
    </span>
  );
}

/** 由哪个 Domo 派出：它的小头像和名字。 */
function SentBy({ id, task }: { id: string; task: string }) {
  useT();
  const avatar = useSessionAvatar(id);
  const name = useApp((state) => titleOf(state.sessions[id]?.session));
  const label = useApp((state) => dispatchedBy(state, task, id));
  return (
    <span role="img" aria-label={label} title={label} className="ml-1.5 flex min-w-8 shrink-[99] items-center gap-1 text-meta text-fg-subtle">
      <DomoAvatar {...avatar} id={id} mood="idle" size="var(--tn-size-icon)" /><span className="truncate">{name}</span>
    </span>
  );
}

/** 第一行是名字和时间，第二行是在哪里和状态。等用户处理时第二行写要决定什么，第一行写项目，Domo 派出的写由谁派出。 */
export function TaskLines({ id, status, when, end, pin = false }: {
  id: string; status: RowStatus;
  /** 代替最近活动时间。 */
  when?: string;
  /** 时间前面的标记。 */
  end?: ReactNode; pin?: boolean;
}) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const source = useApp((state) => needSource(state, id));
  const need = useApp((state) => selectNeed(state, source));
  const text = useApp((state) => need && needText(state, source));
  const count = useApp((state) => need === "waiting" ? pendingCount(state, id) : 0);
  const project = useApp((state) => need && folderName(state, id));
  const agentId = useApp((state) => need && agentBehind(state, id));
  const due = useApp((state) => reminderOf(state, id) === "due");
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-px">
      <span className="flex items-center group-data-actions/row:group-hover/row:pr-12 group-data-actions/row:group-has-focus-visible/row:pr-12 group-data-open/row:pr-12">
        <span className="min-w-12 truncate font-semibold text-fg">{title}</span>
        {agentId && <SentBy id={agentId} task={id} />}
        {project && !agentId && <span title={project} className="ml-1.5 min-w-8 shrink-[99] truncate text-meta text-fg-subtle">{project}</span>}
        <span className={cn(rowEnd, yieldToActions, "ml-auto pl-2")}>{end}{when ?? <Time id={id} clock />}</span>
      </span>
      <span className="flex h-(--tn-type-meta-line) items-center text-meta text-fg-subtle">
        {need ? (
          <Place id={id}>
            {count > 1 && <span className="mr-1 shrink-0 text-status-waiting">{t("needs.pending", { count })}</span>}
            <span title={text} className={cn("min-w-12 truncate", need === "error" ? "text-status-error" : "text-status-waiting")}>{text}</span>
          </Place>
        ) : (
          <>
            {due && <><span className="shrink-0 text-link">{t("activity.due")}</span><Dot /></>}
            <Place id={id} />
          </>
        )}
        <span className="ml-auto flex shrink-0 pl-2 empty:hidden">
          {status !== "idle" ? <StatusSlot status={status} /> : pin && <PushPinIcon aria-hidden className="mx-0.5 size-icon-sm fill-current" />}
        </span>
      </span>
    </span>
  );
}

export function TallTask({ node: { id, children }, when, busy = false, organize = true, pin }: {
  node: TaskNode; when?: string;
  /** 有子任务在忙，自己空闲时也标出来。 */
  busy?: boolean;
  organize?: boolean; pin?: boolean;
}) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const selected = useApp((state) => selectedChat(state) === id);
  const offline = useApp((state) => !sessionOnline(state, id));
  const open = useShell((state) => !!state.expanded[id]);
  const own = useRowStatus(id);
  const dimAgent = useCacheDimmed(id, own);
  const requestId = useApp(state => own === "waiting" ? childRequestKey(state, id) : undefined);
  const folded = useContext(Folded);
  const status = busy && (own === "idle" || own === "unread") ? "background" : own;
  if (folded && selected) return null;
  return (
    <li>
      <TaskActions id={id} x={TALL_X} organize={organize} top="30%" className={cn(offline && "opacity-50", selected && "bg-selected data-open:bg-selected")}>
        <TaskTrigger id={id} selected={selected} requestId={requestId} className="h-row-medium w-full items-center gap-2.5 pr-2" style={{ paddingLeft: X0 }}>
          {/* 比 Domo 的头像小，在同样宽的一列里居中，名字左缘和 Domo 对齐。 */}
          <span className="flex w-avatar shrink-0 justify-center"><TaskAvatar id={id} dimAgent={dimAgent} size="var(--tn-size-avatar-medium)" /></span>
          <TaskLines
            id={id} status={status} when={when} pin={pin}
            end={!open && children.length > 0 && <span title={t("sidebar.childCount", { count: children.length })}>+{children.length}</span>}
          />
        </TaskTrigger>
        {children.length > 0 && <FoldArrow open={open} label={t("sidebar.subtasks", { name: title })} toggle={() => toggleExpanded(id)} style={{ top: "calc((var(--tn-size-row-medium) - 16px) / 2)", left: "-4px" }} />}
      </TaskActions>
      {children.length > 0 && (
        <Fold open={open} nodes={children} renderKept={(node) => <TaskItem node={node} x={TALL_X} organize={false} />}>
          <ul>
            {children.map((child, index) => (
              <TaskItem key={child.id} node={child} x={TALL_X} organize={false} line={index < children.length - 1 ? "more" : "last"} lineX={`calc(${X0} + var(--tn-size-avatar) / 2)`} />
            ))}
          </ul>
        </Fold>
      )}
    </li>
  );
}
