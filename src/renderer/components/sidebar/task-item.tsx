import { ArrowBendDownRightIcon, PushPinIcon, TreeStructureIcon } from "@phosphor-icons/react";
import { useContext, type CSSProperties, type ReactNode } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { useT } from "@/i18n";
import { clock, shortAgo } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { folderOf, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import {
  belongsTo, dispatchedBy, dispatcherOf, isScratch, isSuperAgent, LOCAL_HOST, sessionBranch, sessionHost, sessionProject, titleOf, useApp, useRowStatus, useSlice, type AppState,
} from "@/state/store";
import { Fold, Folded } from "./fold";
import { Chevron, iconSlot, indent, rowEnd, yieldToActions } from "./row";
import { StatusSlot } from "./status-slot";
import { TaskActions } from "./task-actions";
import { useCacheDimmed } from "./task-cache";
import { TaskTrigger, useTaskAgent } from "./task-trigger";

/** 子对话的连线，从父对话图标正下方拐到子对话图标前。 */
function Branch({ x, left, last }: { x: string; left: string; last: boolean }) {
  return (
    <>
      <span aria-hidden className="absolute top-0 h-[calc(var(--tn-size-row)/2)] rounded-bl-md border-b-[1.25px] border-l-[1.25px] border-line-strong" style={{ left, width: `calc(${x} - ${left} - 4px)` }} />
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

/** 最近活动时间，clock 是写时刻，否则写多久前。 */
export function Time({ id, clock: exact = false }: { id: string; clock?: boolean }) {
  const at = useSlice(id, activeAt);
  const now = useApp((state) => state.now);
  return at ? <time dateTime={new Date(at).toISOString()}>{(exact ? clock : shortAgo)(at, now)}</time> : null;
}

/** 由谁派出。总管派出的和其他项目的对话派出的图标不同。 */
function Dispatcher({ id }: { id: string }) {
  useT();
  const label = useApp((state) => {
    const from = dispatcherOf(state, id);
    return from && dispatchedBy(state, id, from.id);
  });
  const agent = useApp((state) => isSuperAgent(state, dispatcherOf(state, id)?.id ?? ""));
  if (label === undefined) return null;
  const Icon = agent ? TreeStructureIcon : ArrowBendDownRightIcon;
  return <span role="img" aria-label={label} title={label}><Icon aria-hidden className="mx-0.5 size-icon-sm" /></span>;
}

/** 展开或收起下级的箭头。普通对话的在图标前面，由 style 定位；Domo 的在名字后面。 */
export function FoldArrow({ open, label, toggle, className, style }: { open: boolean; label: string; toggle(): void; className?: string; style?: CSSProperties }) {
  return (
    <button
      type="button" aria-label={label} aria-expanded={open} onClick={toggle} style={style}
      className={cn("absolute flex h-4 w-3 items-center justify-center rounded-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus", className)}
    >
      <Chevron open={open} className="size-2.5" />
    </button>
  );
}

/** 一行对话。行尾有状态就显示状态，没有才显示时间。 */
function TaskRow({ id, x, note, end, time = true, organize = false, dim = false, fold }: {
  id: string;
  /** 图标左缘。 */
  x: string;
  /** 行尾的一小段文字，放不下时先截它。 */
  note?: string;
  /** 状态前面的标记。 */
  end?: ReactNode;
  time?: boolean;
  organize?: boolean;
  dim?: boolean;
  /** 有下级时，图标前面的箭头。 */
  fold?: { open: boolean; label: string; toggle(): void };
}) {
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const agent = useTaskAgent(id);
  const selected = useApp((state) => state.selectedId === id);
  const status = useRowStatus(id);
  const dimIcon = useCacheDimmed(id) && status !== "running" && status !== "starting" && status !== "waiting";
  return (
    <TaskActions id={id} x={indent(x)} organize={organize} className={cn(dim && "opacity-50", selected && "bg-selected data-open:bg-selected")}>
      <TaskTrigger
        id={id} selected={selected} style={{ paddingLeft: x }}
        className={cn(
          "h-row w-full items-center pr-2 group-data-actions/row:group-hover/row:pr-14 group-data-actions/row:group-has-focus-visible/row:pr-14 group-data-open/row:pr-14",
          status === "unread" && "font-semibold", selected || status === "unread" ? "text-fg" : "text-fg-body group-hover/row:text-fg",
        )}
      >
        <span className={cn(iconSlot, "text-fg-subtle")}>
          <HarnessMark name={agent} className={cn("size-icon", dimIcon && "opacity-50 grayscale")} />
        </span>
        <span className="min-w-12 flex-1 truncate">{title}</span>
        {note && <span title={note} className={cn(rowEnd, yieldToActions, "block max-w-24 min-w-0 shrink-[99] truncate")}>{note}</span>}
        <span className={cn(rowEnd, yieldToActions, "empty:hidden", note && "ml-1.5")}>
          {end}
          {status !== "idle" ? <StatusSlot status={status} /> : time && <Time id={id} />}
        </span>
      </TaskTrigger>
      {fold && <FoldArrow {...fold} style={{ top: "calc((var(--tn-size-row) - 16px) / 2)", left: `max(${indent(x, -1)} + 1px, -4px)` }} />}
    </TaskActions>
  );
}

/** 对话和它的子对话。 */
export function TaskItem({ node: { id, children }, x, note, pin = false, organize = true, line, lineX = `calc(${indent(x, -1)} + var(--tn-size-icon) / 2)`, ...row }: {
  node: TaskNode; x: string; note?: string;
  /** 行尾带图钉，不再显示时间。 */
  pin?: boolean;
  organize?: boolean;
  /** 是子对话时画连线，last 表示后面没有了。 */
  line?: "more" | "last";
  /** 连线的位置，即父对话图标的中线。 */
  lineX?: string;
  dim?: boolean;
}) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const branch = useApp((state) => worktreeBranch(state, id));
  // 状态视图里子对话先收成“+n”，点开再列。
  const activity = useShell((state) => state.activity);
  const open = useShell((state) => activity ? !!state.expanded[id] : !state.folded[id]);
  const folded = useContext(Folded);
  const selected = useApp((state) => state.selectedId === id);
  if (folded && selected) return null;
  return (
    <li className="relative">
      {line && <Branch x={x} left={lineX} last={line === "last"} />}
      <TaskRow
        id={id} x={x} note={note ?? branch} organize={organize} {...row} time={!pin}
        end={<>
          {!open && children.length > 0 && <span title={t("sidebar.childCount", { count: children.length })}>+{children.length}</span>}
          {!line && !activity && <Dispatcher id={id} />}
          {pin && <PushPinIcon aria-hidden weight="fill" className="mx-0.5 size-icon-sm" />}
        </>}
        fold={children.length ? { open, label: t("sidebar.subtasks", { name: title }), toggle: () => (activity ? toggleExpanded : toggleFolded)(id) } : undefined}
      />
      {children.length > 0 && (
        <Fold open={open} nodes={children} renderKept={(node) => <TaskItem node={node} x={indent(x)} organize={false} line="last" />}>
          <ul>{children.map((child, index) => <TaskItem key={child.id} node={child} x={indent(x)} organize={false} line={index < children.length - 1 ? "more" : "last"} />)}</ul>
        </Fold>
      )}
    </li>
  );
}

/** “再显示 N 个”和“收起”，x 是文字左缘。 */
export function MoreRow({ x, open, hidden, onToggle }: { x: string; open: boolean; hidden: number; onToggle(): void }) {
  const t = useT();
  return (
    <button
      type="button" data-row onClick={onToggle} style={{ paddingLeft: x }}
      className="mb-px flex h-row w-full items-center rounded-md text-ui text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
    >
      {open ? t("sidebar.showLess") : t("sidebar.showMore", { count: hidden })}
    </button>
  );
}
