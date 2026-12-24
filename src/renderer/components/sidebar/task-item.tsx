import { CornerDownRight, Pin, Waypoints } from "lucide-react";
import { useContext, useEffect, type ReactNode } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { LocalMark } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { ago, shortAgo } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { folderOf, idsOf, type TaskNode } from "@/lib/sidebar-groups";
import { openAgent } from "@/state/panels";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import {
  belongsTo, dispatcherOf, isScratch, isSuperAgent, LOCAL_HOST, needText, selectNeed, sessionBranch, sessionHost, sessionOnline, sessionProject, titleOf, useApp, useRowStatus, useRowStatuses, useSlice, type AppState,
} from "@/state/store";
import { Fold, Folded } from "./fold";
import { Chevron, iconSlot, rowEnd, STEP, X0, yieldToActions } from "./row";
import { statusLabels, StatusMark, StatusSlot } from "./status-slot";
import { TaskActions } from "./task-actions";
import { TaskTrigger, useTaskAgent } from "./task-trigger";
import { useUrgent } from "./use-tasks";

/** 子对话的连线，从父对话图标正下方拐到子对话图标前。 */
function Branch({ x, last }: { x: number; last: boolean }) {
  const left = x - STEP + 7;
  return (
    <>
      <span aria-hidden className="absolute top-0 h-[15px] w-[11px] rounded-bl-md border-b-[1.25px] border-l-[1.25px] border-line-strong" style={{ left }} />
      {!last && <span aria-hidden className="absolute inset-y-0 border-l-[1.25px] border-line-strong" style={{ left }} />}
    </>
  );
}

/** 在附加工作树里做的任务，标出分支。 */
function worktreeBranch(state: AppState, id: string): string | undefined {
  const workspace = state.sessions[id]?.session?.workspace;
  return (workspace ?? sessionProject(state, id)?.repository)?.worktree ? sessionBranch(state, id) : undefined;
}

/** 任务在哪个文件夹，不带电脑名。 */
export function folderName(state: AppState, id: string): string {
  const project = sessionProject(state, id);
  return !project || isScratch(project) ? belongsTo(state, id) : folderOf(sessionHost(state, id)!.projects, project).name;
}

/** 不按电脑分开列时写在哪里：文件夹、分支，不在本机时加上电脑名。 */
export const placeText = (state: AppState, id: string, branch?: string): string =>
  [folderName(state, id), branch, state.sessions[id]?.hostId !== LOCAL_HOST && sessionHost(state, id)?.name].filter(Boolean).join(" · ");

/** “待查看”的第二行：在哪里和多久前。 */
export function TaskPlace({ id }: { id: string }) {
  useT();
  const place = useApp((state) => placeText(state, id, sessionBranch(state, id)));
  const at = useSlice(id, activeAt);
  const now = useApp((state) => state.now);
  return (
    <>
      <span title={place} className="truncate">{place}</span>
      {!!at && <time dateTime={new Date(at).toISOString()} className="shrink-0 whitespace-pre">{` · ${ago(at, now)}`}</time>}
    </>
  );
}

/** “需要你”的第二行：要决定什么。note 是总管面板上的决定。 */
export function TaskNeed({ id, note }: { id: string; note?: string }) {
  useT();
  const own = useApp((state) => needText(state, id));
  const failed = useApp((state) => selectNeed(state, id) === "error");
  const text = note ?? own;
  return <span title={text} className={cn("truncate", failed ? "text-status-error" : "text-status-waiting")}>{text}</span>;
}

function Time({ id }: { id: string }) {
  const at = useSlice(id, activeAt);
  const now = useApp((state) => state.now);
  return at ? <time dateTime={new Date(at).toISOString()}>{shortAgo(at, now)}</time> : null;
}

/** 由谁派出。总管派出的和其他项目的对话派出的图标不同。 */
function Dispatcher({ id }: { id: string }) {
  const t = useT();
  const name = useApp((state) => {
    const from = dispatcherOf(state, id);
    return from && titleOf(from);
  });
  const agent = useApp((state) => isSuperAgent(state, dispatcherOf(state, id)?.id ?? ""));
  if (name === undefined) return null;
  const label = t("sidebar.dispatchedBy", { name });
  const Icon = agent ? Waypoints : CornerDownRight;
  return <span role="img" aria-label={label} title={label}><Icon aria-hidden className="mx-0.5 size-3" /></span>;
}

/** 一行对话。行尾有状态就显示状态，没有才显示时间。 */
function TaskRow({ id, x, icon, note, end, tail, detail, time = true, busy = false, organize = false, dim = false, fold }: {
  id: string;
  /** 图标左缘。 */
  x: number;
  /** 省略时用助手的图标。 */
  icon?: ReactNode;
  /** 行尾的一小段文字，放不下时先截它。 */
  note?: string;
  /** 状态前面的标记。 */
  end?: ReactNode;
  /** 行尾能点的内容，和状态一起一直显示，不给悬停时的按钮让位。 */
  tail?: ReactNode;
  /** 第二行。 */
  detail?: ReactNode;
  time?: boolean;
  /** 有子任务在忙，自己空闲时也标出来。 */
  busy?: boolean;
  organize?: boolean;
  dim?: boolean;
  /** 有下级时，图标前面的箭头。 */
  fold?: { open: boolean; label: string; toggle(): void };
}) {
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const agent = useTaskAgent(id);
  const selected = useApp((state) => state.selectedId === id);
  const own = useRowStatus(id);
  const status = busy && (own === "idle" || own === "unread") ? "background" : own;
  const slot = status !== "idle" && <StatusSlot status={status} />;
  return (
    <TaskActions
      id={id} x={x} organize={organize} className={cn(dim && "opacity-50", selected && "bg-selected data-open:bg-selected")}
      tail={tail && <div className={cn(rowEnd, "mr-2 ml-0")}>{tail}{slot}</div>}
    >
      <TaskTrigger
        id={id} selected={selected} style={{ paddingLeft: x }}
        className={cn(
          "w-full flex-col pr-2 group-data-actions/row:group-hover/row:pr-14 group-data-actions/row:group-has-focus-visible/row:pr-14 group-data-open/row:pr-14",
          detail ? "h-11.5" : "h-7.5", selected ? "text-fg" : "text-fg-body group-hover/row:text-fg",
        )}
      >
        <span className={cn("flex h-7.5 w-full shrink-0 items-center", status === "unread" && !selected && "font-medium text-fg")}>
          <span className={cn(iconSlot, "text-fg-subtle")}>
            {icon ?? <HarnessMark name={agent} className={cn("size-3.5", (status === "idle" || status === "interrupted") && "opacity-50 grayscale")} />}
          </span>
          <span className="min-w-12 flex-1 truncate">{title}</span>
          {note && <span title={note} className={cn(rowEnd, yieldToActions, "block max-w-24 min-w-0 shrink-[99] truncate")}>{note}</span>}
          <span className={cn(rowEnd, yieldToActions, "empty:hidden", note && "ml-1.5")}>
            {end}
            {!tail && (slot || (time && <Time id={id} />))}
          </span>
        </span>
        {detail && <span className="-mt-1 flex h-4 w-full shrink-0 pl-5.5 text-[11.5px] leading-4 font-normal text-fg-subtle">{detail}</span>}
      </TaskTrigger>
      {fold && (
        <button
          type="button" aria-label={fold.label} aria-expanded={fold.open} onClick={fold.toggle}
          className="absolute top-[7px] flex size-4 items-center justify-center rounded-sm outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-focus"
          style={{ left: Math.max(x - STEP - 1, -5) }}
        >
          <Chevron open={fold.open} />
        </button>
      )}
    </TaskActions>
  );
}

/** 对话和它的子对话。 */
export function TaskItem({ node: { id, children }, x, note, pin = false, organize = true, line, ...row }: {
  node: TaskNode; x: number; note?: string;
  /** 行尾带图钉，不再显示时间。 */
  pin?: boolean;
  organize?: boolean;
  /** 是子对话时画连线，last 表示后面没有了。 */
  line?: "more" | "last";
  icon?: ReactNode; detail?: ReactNode; time?: boolean; busy?: boolean; dim?: boolean;
}) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const branch = useApp((state) => worktreeBranch(state, id));
  // 活动视图里子对话先收成“+n”，点开再列。
  const activity = useShell((state) => state.activity);
  const open = useShell((state) => activity ? !!state.expanded[id] : !state.folded[id]);
  const folded = useContext(Folded);
  const selected = useApp((state) => state.selectedId === id);
  if (folded && selected) return null;
  return (
    <li className="relative">
      {line && <Branch x={x} last={line === "last"} />}
      <TaskRow
        id={id} x={x} note={note ?? (row.detail ? undefined : branch)} organize={organize} {...row} time={!pin && row.time}
        end={<>
          {!open && children.length > 0 && <span title={t("sidebar.childCount", { count: children.length })}>+{children.length}</span>}
          {!line && !activity && <Dispatcher id={id} />}
          {pin && <Pin aria-hidden className="mx-0.5 size-3" />}
        </>}
        fold={children.length ? { open, label: t("sidebar.subtasks", { name: title }), toggle: () => (activity ? toggleExpanded : toggleFolded)(id) } : undefined}
      />
      {children.length > 0 && (
        <Fold open={open} nodes={children} renderKept={(node) => <TaskItem node={node} x={x + STEP} organize={false} line="last" />}>
          <ul>{children.map((child, index) => <TaskItem key={child.id} node={child} x={x + STEP} organize={false} line={index < children.length - 1 ? "more" : "last"} />)}</ul>
        </Fold>
      )}
    </li>
  );
}

/** 展开后先列这么多个话题。 */
const TOPICS = 3;

/** 话题，前几个之外的点了再列。正打开的和在进行的不收起。 */
function Topics({ id, topics }: { id: string; topics: TaskNode[] }) {
  const key = `topics:${id}/all`;
  const all = useShell((state) => state.expanded[key]);
  const selectedId = useApp((state) => state.selectedId);
  const statuses = useRowStatuses(topics.map((topic) => topic.id));
  const visible = topics.filter((topic, index) => index < TOPICS || topic.id === selectedId || !["idle", "unread", "interrupted"].includes(statuses[index]!));
  const hidden = topics.length - visible.length;
  return (
    <>
      {(all ? topics : visible).map((topic) => <TaskItem key={topic.id} node={topic} x={X0 + STEP} organize={false} />)}
      {hidden > 0 && <li><MoreRow x={X0 + STEP * 2} open={!!all} hidden={hidden} onToggle={() => toggleExpanded(key)} /></li>}
    </>
  );
}

/** “再显示 N 个”和“收起”，x 是文字左缘。 */
export function MoreRow({ x, open, hidden, onToggle }: { x: number; open: boolean; hidden: number; onToggle(): void }) {
  const t = useT();
  return (
    <button
      type="button" data-row onClick={onToggle} style={{ paddingLeft: x }}
      className="mb-px flex h-7.5 w-full items-center rounded-md text-[12.5px] text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
    >
      {open ? t("sidebar.showLess") : t("sidebar.showMore", { count: hidden })}
    </button>
  );
}

/** 总管行尾的话题数，收起时带上其中最要紧的状态。 */
function TopicCount({ topics, open }: { topics: TaskNode[]; open: boolean }) {
  const t = useT();
  const urgent = useUrgent(topics);
  const status = open ? undefined : urgent;
  return (
    <>
      {t("topic.count", { count: topics.length })}
      {status && <span role="img" aria-label={t("topic.status", { status: t(statusLabels[status]) })} className="flex min-w-3 justify-center"><StatusMark status={status} /></span>}
    </>
  );
}

const NONE: TaskNode[] = [];

/** 总管一行，下面是它的话题和原生子助手，默认收起。hidden 是它派出的、没有在别处列出的任务，只有正打开的留一行。 */
export function AgentItem({ node: { id, children }, x, topics = NONE, hidden = NONE }: { node: TaskNode; x: number; topics?: TaskNode[]; hidden?: TaskNode[] }) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const host = useApp((state) => sessionHost(state, id)?.name);
  const offline = useApp((state) => !sessionOnline(state, id));
  const dispatched = useApp((state) => state.sessionOrder.filter((item) => state.sessions[item]?.session?.delegatedFrom?.sessionId === id).length);
  const key = `topics:${id}`;
  const open = useShell((state) => !!state.expanded[key]);
  const nodes = [...children, ...topics];
  const inside = useApp((state) => !!state.selectedId && idsOf(topics).includes(state.selectedId));
  // 打开一个话题时让它在侧栏里看得见，之后仍可收起。
  useEffect(() => {
    if (inside) useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: true } }));
  }, [inside, key]);
  return (
    <li>
      <TaskRow
        id={id} x={x} icon={<Waypoints aria-hidden className="size-3.5" />} note={hostId === LOCAL_HOST ? undefined : host} time={false} dim={offline}
        end={<>
          <LocalMark hostId={hostId} />
          {topics.length > 0 && <TopicCount topics={topics} open={open} />}
        </>}
        tail={dispatched > 0 && (
          <button type="button" aria-label={t("sidebar.openBoard", { name: title, count: dispatched })} onClick={() => openAgent(id)} className="rounded-sm outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
            {t("sidebar.dispatched", { count: dispatched })}
          </button>
        )}
        fold={nodes.length ? { open, label: t(topics.length ? "topic.list" : "sidebar.subtasks", { name: title }), toggle: () => toggleExpanded(key) } : undefined}
      />
      {nodes.length > 0 && (
        <Fold open={open} nodes={nodes} renderKept={(node) => <TaskItem node={node} x={x + STEP} organize={false} />}>
          <ul>
            {children.map((child, index) => <TaskItem key={child.id} node={child} x={x + STEP} organize={false} line={index < children.length - 1 ? "more" : "last"} />)}
            <Topics id={id} topics={topics} />
          </ul>
        </Fold>
      )}
      <Fold open={false} nodes={hidden} renderKept={(node) => <TaskItem node={node} x={x + STEP} />}>{null}</Fold>
    </li>
  );
}
