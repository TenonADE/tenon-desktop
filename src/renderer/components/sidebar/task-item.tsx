import { ChevronRight, Waypoints } from "lucide-react";
import { useEffect } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { HostPlace, LocalMark } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { folderOf, type TaskNode } from "@/lib/sidebar-groups";
import { activeAt } from "@/state/session-reducer";
import { toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import {
  belongsTo, dispatcherName, isScratch, LOCAL_HOST, sessionBranch, sessionHost, sessionOnline, sessionProject, titleOf, useApp, useRowStatus, useRowStatuses, useSlice, type AppState,
} from "@/state/store";
import { Fold } from "./fold";
import { statusLabels, StatusMark, StatusSlot } from "./status-slot";
import { TaskActions, yieldToMenu } from "./task-actions";
import { TaskTrigger, useTaskAgent } from "./task-trigger";

/** 图标左缘：文件夹视图的第一层与项目名对齐，不在文件夹里的给折叠箭头留位，每深一层再缩进 22。 */
const indent = (depth: number, inFolder: boolean) => (inFolder ? 30 : 22) + depth * 22;

/** 标题下面的小字，和标题对齐。 */
const subline = "-mt-1 flex h-4 w-full shrink-0 pl-6 text-[11.5px] leading-4 font-normal text-fg-subtle";

/** 父子之间的树线，从父任务图标正下方拐到子任务图标前。 */
function Branch({ left, last }: { left: number; last: boolean }) {
  return (
    <>
      <span aria-hidden className="absolute top-0 h-[15px] w-2 rounded-bl-sm border-b border-l border-line-strong" style={{ left }} />
      {!last && <span aria-hidden className="absolute inset-y-0 border-l border-line-strong" style={{ left }} />}
    </>
  );
}

/** 在附加工作树里做的任务，标出分支。 */
function worktreeBranch(state: AppState, id: string): string | undefined {
  const workspace = state.sessions[id]?.session?.workspace;
  return (workspace ?? sessionProject(state, id)?.repository)?.worktree ? sessionBranch(state, id) : undefined;
}

/** 任务在“电脑 · 文件夹 · 分支”，没有的部分省略。 */
function Place({ id }: { id: string }) {
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const computer = useApp((state) => sessionHost(state, id)?.name);
  const place = useApp((state) => {
    const project = sessionProject(state, id);
    const folder = !project || isScratch(project) ? belongsTo(state, id) : folderOf(sessionHost(state, id)!.projects, project).name;
    return [folder, sessionBranch(state, id)].filter(Boolean).map((part) => ` · ${part}`).join("");
  });
  return <HostPlace hostId={hostId} name={computer ?? ""} rest={place} className="flex-1" />;
}

function Time({ id, now }: { id: string; now: number }) {
  useT();
  const at = useSlice(id, activeAt);
  return at ? <time dateTime={new Date(at).toISOString()} className="shrink-0">{ago(at, now)}</time> : null;
}

/** 收起时也要让人看到的话题状态，先列最要紧的。 */
const TOPIC_STATUS = ["waiting", "error", "running", "background", "starting", "unread"] as const;
/** 展开后先列这么多个话题。 */
const TOPICS = 3;

/** 总管行上的话题数，收起时带上其中最要紧的状态。 */
function TopicCount({ topics, open }: { topics: TaskNode[]; open: boolean }) {
  const t = useT();
  const statuses = useRowStatuses(topics.map(({ id }) => id));
  const status = open ? undefined : TOPIC_STATUS.find((item) => statuses.includes(item));
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11.5px] font-normal text-fg-subtle">
      {t("topic.count", { count: topics.length })}
      {status && <span role="img" aria-label={t("topic.status", { status: t(statusLabels[status]) })} className="flex min-w-3 justify-center"><StatusMark status={status} /></span>}
    </span>
  );
}

/** 展开的话题，前几个之外的点了再列。正打开的和在进行的不收起。 */
function Topics({ id, topics }: { id: string; topics: TaskNode[] }) {
  const t = useT();
  const key = `topics:${id}/all`;
  const all = useShell((state) => state.expanded[key]);
  const selectedId = useApp((state) => state.selectedId);
  const statuses = useRowStatuses(topics.map((topic) => topic.id));
  const visible = topics.filter((topic, index) => index < TOPICS || topic.id === selectedId || !["idle", "unread", "interrupted"].includes(statuses[index]!));
  const hidden = topics.length - visible.length;
  const shown = all ? topics : visible;
  return (
    <>
      {shown.map((topic, index) => <TaskItem key={topic.id} node={topic} depth={1} flat last={index === shown.length - 1 && !hidden} />)}
      {hidden > 0 && (
        <li className="relative">
          <Branch left={indent(1, false) - 15} last />
          <button
            type="button" data-row onClick={() => toggleExpanded(key)} style={{ paddingLeft: indent(1, false) }}
            className="mb-0.5 flex h-7 w-full items-center rounded-md text-[12.5px] text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            {all ? t("sidebar.showLess") : t("sidebar.showMore", { count: hidden })}
          </button>
        </li>
      )}
    </>
  );
}

const NO_TOPICS: TaskNode[] = [];

/** 任务和它的子任务。总管派出的多一行，写明由谁派出；给出 now 时再加一行，写在哪里、多久前。 */
export function TaskItem({ node: { id, children }, topics = NO_TOPICS, depth = 0, last = false, now, pinnable = depth === 0, computer = false, flat = computer }: {
  node: TaskNode; depth?: number; last?: boolean; now?: number; pinnable?: boolean;
  /** 不在电脑分组里的，行尾标出所在电脑。 */
  computer?: boolean;
  /** 不在文件夹里，缩进少一些。 */
  flat?: boolean;
  /** 总管的话题，默认收起。 */
  topics?: TaskNode[];
}) {
  const t = useT();
  const detailed = now !== undefined;
  const hasTopics = topics.length > 0;
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const agent = useTaskAgent(id);
  const selected = useApp((state) => state.selectedId === id);
  const status = useRowStatus(id);
  const dispatcher = useApp((state) => dispatcherName(state, id));
  const note = useApp((state) => {
    if (detailed) return;
    const host = computer && sessionHost(state, id);
    if (!host) return worktreeBranch(state, id);
    // 有话题的总管行还要放数量，本机只留标识，给名字让出位置。
    return hasTopics && host.id === LOCAL_HOST ? undefined : host.name;
  });
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const offline = useApp((state) => (detailed || computer) && !sessionOnline(state, id));
  const topicsKey = `topics:${id}`;
  const open = useShell((state) => hasTopics ? !!state.expanded[topicsKey] : !state.folded[id]);
  const inside = useApp((state) => hasTopics && topics.some((topic) => topic.id === state.selectedId));
  // 打开一个话题时让它在侧栏里看得见，之后仍可收起。
  useEffect(() => {
    if (inside) useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [topicsKey]: true } }));
  }, [inside, topicsKey]);
  const nested = children.length > 0 || hasTopics;
  const left = indent(depth, !detailed && !flat);
  return (
    <li className="relative flex flex-col">
      {depth > 0 && <Branch left={left - 15} last={last} />}
      <div data-row className={cn("group relative mb-0.5", detailed && dispatcher ? "h-15.5" : detailed || dispatcher ? "h-11.5" : "h-7.5", offline && "opacity-50")}>
        <TaskActions
          id={id} pinnable={pinnable} className="h-full" buttonClass="top-[5px] right-1.5"
          inputClass="top-0.5 right-1 h-6.5" inputStyle={{ left: left + 20 }}
        >
          <TaskTrigger
            id={id} selected={selected}
            className={cn(
              "size-full min-w-0 flex-col pr-2",
              selected ? "bg-selected text-fg" : "text-fg-body group-hover:text-fg",
            )}
            style={{ paddingLeft: left }}
          >
            <span className={cn("flex h-7.5 w-full shrink-0 items-center gap-2", status === "unread" && !selected && "font-medium text-fg")}>
              <HarnessMark name={agent} className="size-4 shrink-0 text-fg-subtle" />
              <span className="min-w-0 flex-1 truncate">{title}</span>
              {note && <span title={note} className={cn("shrink-0 truncate text-[11.5px] font-normal text-fg-subtle", computer ? "max-w-1/3" : "max-w-20")}>{note}</span>}
              {computer && <LocalMark hostId={hostId} className="-ml-1" />}
              {hasTopics && <TopicCount topics={topics} open={open} />}
              <span className={cn("flex shrink-0", yieldToMenu)}><StatusSlot status={status} /></span>
            </span>
            {dispatcher && (
              <span title={t("sidebar.dispatchedBy", { name: dispatcher })} className={cn(subline, "items-center gap-1")}>
                <Waypoints aria-hidden className="size-3 shrink-0" /><span className="truncate">{t("sidebar.dispatchedBy", { name: dispatcher })}</span>
              </span>
            )}
            {detailed && <span className={cn(subline, "gap-2", dispatcher && "mt-0")}><Place id={id} /><Time id={id} now={now} /></span>}
          </TaskTrigger>
        </TaskActions>
        {nested && (
          <button
            type="button"
            aria-label={t(hasTopics ? "topic.list" : "sidebar.subtasks", { name: title })}
            aria-expanded={open}
            onClick={() => hasTopics ? toggleExpanded(topicsKey) : toggleFolded(id)}
            className={cn(
              "absolute top-[5px] flex size-5 items-center justify-center rounded-sm text-fg-subtle outline-none hover:bg-selected hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus",
              open && "opacity-0 group-hover:opacity-100",
            )}
            style={{ left: left - 22 }}
          >
            <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </button>
        )}
        {nested && open && (
          <span aria-hidden className="absolute top-[23px] -bottom-0.5 border-l border-line-strong" style={{ left: left + 7 }} />
        )}
      </div>
      {nested && (
        <Fold open={open}>
          <ul>
            {children.map((child, index) => (
              <TaskItem key={child.id} node={child} depth={depth + 1} flat={flat} last={index === children.length - 1 && !hasTopics} now={now} />
            ))}
            {hasTopics && <Topics id={id} topics={topics} />}
          </ul>
        </Fold>
      )}
    </li>
  );
}
