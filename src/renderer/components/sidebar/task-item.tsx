import { ArrowBendDownRightIcon, PushPinIcon, TreeStructureIcon } from "@phosphor-icons/react";
import { useContext, type ReactNode } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { useT } from "@/i18n";
import { ago, shortAgo } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { folderOf, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import {
  belongsTo, dispatcherOf, isScratch, isSuperAgent, LOCAL_HOST, needText, selectNeed, sessionBranch, sessionHost, sessionProject, titleOf, useApp, useRowStatus, useSlice, type AppState,
} from "@/state/store";
import { Fold, Folded } from "./fold";
import { Chevron, iconSlot, indent, rowEnd, yieldToActions } from "./row";
import { StatusSlot } from "./status-slot";
import { TaskActions } from "./task-actions";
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

/** “需要你”的第二行：要决定什么。 */
export function TaskNeed({ id }: { id: string }) {
  useT();
  const text = useApp((state) => needText(state, id));
  const failed = useApp((state) => selectNeed(state, id) === "error");
  return <span title={text} className={cn("truncate", failed ? "text-status-error" : "text-status-waiting")}>{text}</span>;
}

export function Time({ id }: { id: string }) {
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
  const Icon = agent ? TreeStructureIcon : ArrowBendDownRightIcon;
  return <span role="img" aria-label={label} title={label}><Icon aria-hidden className="mx-0.5 size-icon-sm" /></span>;
}

/** 图标前面的箭头，展开或收起下级。 */
export function FoldArrow({ open, label, toggle, top, left }: { open: boolean; label: string; toggle(): void; top: string; left: string }) {
  return (
    <button
      type="button" aria-label={label} aria-expanded={open} onClick={toggle} style={{ top, left }}
      className="absolute flex size-4 items-center justify-center rounded-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
    >
      <Chevron open={open} />
    </button>
  );
}

/** 一行对话。行尾有状态就显示状态，没有才显示时间。 */
function TaskRow({ id, x, note, end, detail, time = true, busy = false, organize = false, dim = false, fold }: {
  id: string;
  /** 图标左缘。 */
  x: string;
  /** 行尾的一小段文字，放不下时先截它。 */
  note?: string;
  /** 状态前面的标记。 */
  end?: ReactNode;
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
  return (
    <TaskActions id={id} x={indent(x)} organize={organize} className={cn(dim && "opacity-50", selected && "bg-selected data-open:bg-selected")}>
      <TaskTrigger
        id={id} selected={selected} style={{ paddingLeft: x }}
        className={cn(
          "w-full flex-col pr-2 group-data-actions/row:group-hover/row:pr-14 group-data-actions/row:group-has-focus-visible/row:pr-14 group-data-open/row:pr-14",
          detail ? "h-row-tall" : "h-row", selected ? "text-fg" : "text-fg-body group-hover/row:text-fg",
        )}
      >
        <span className={cn("flex h-row w-full shrink-0 items-center", status === "unread" && !selected && "font-medium text-fg")}>
          <span className={cn(iconSlot, "text-fg-subtle")}>
            <HarnessMark name={agent} className={cn("size-icon", (status === "idle" || status === "interrupted") && "opacity-50 grayscale")} />
          </span>
          <span className="min-w-12 flex-1 truncate">{title}</span>
          {note && <span title={note} className={cn(rowEnd, yieldToActions, "block max-w-24 min-w-0 shrink-[99] truncate")}>{note}</span>}
          <span className={cn(rowEnd, yieldToActions, "empty:hidden", note && "ml-1.5")}>
            {end}
            {status !== "idle" ? <StatusSlot status={status} /> : time && <Time id={id} />}
          </span>
        </span>
        {detail && <span className="-mt-1 flex w-full shrink-0 pl-indent text-meta font-normal text-fg-subtle">{detail}</span>}
      </TaskTrigger>
      {fold && <FoldArrow {...fold} top="calc((var(--tn-size-row) - 16px) / 2)" left={`max(${indent(x, -1)} - 1px, -5px)`} />}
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
  detail?: ReactNode; time?: boolean; busy?: boolean; dim?: boolean;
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
      {line && <Branch x={x} left={lineX} last={line === "last"} />}
      <TaskRow
        id={id} x={x} note={note ?? (row.detail ? undefined : branch)} organize={organize} {...row} time={!pin && row.time}
        end={<>
          {!open && children.length > 0 && <span title={t("sidebar.childCount", { count: children.length })}>+{children.length}</span>}
          {!line && !activity && <Dispatcher id={id} />}
          {pin && <PushPinIcon aria-hidden className="mx-0.5 size-icon-sm" />}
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
