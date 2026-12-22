import { ChevronRight, Folder, Waypoints } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { HarnessMark } from "@/components/harness-mark";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { groupByStatus, taskKind, taskTree, type StatusCard, type StatusGroupKey } from "@/lib/sidebar-groups";
import { selectSession } from "@/state/actions";
import { groupKey, useShell } from "@/state/shell";
import { sessionHost, sessionProject, selectRowStatus, useApp, useSlice } from "@/state/store";
import { kindLabels } from "./session-list";
import { StatusMark, StatusSlot } from "./status-slot";
import { TaskActions, yieldToMenu } from "./task-actions";
import { TaskTrigger, useTaskAgent } from "./task-trigger";

/** 需要一眼看清的状态，在图形旁配短文字。 */
const shortLabels = {
  waiting: ["statusView.waiting", "text-status-waiting"],
  error: ["statusView.error", "text-status-error"],
  running: ["statusView.running", "text-status-running"],
} as const;

const childLabels = {
  waiting: "statusView.childWaiting",
  error: "statusView.childError",
  unread: "statusView.childUnread",
  running: "statusView.childActive",
  background: "statusView.childActive",
  starting: "statusView.childActive",
} as const;

/** 任务属于哪个项目，图标和按项目查看时一致。 */
function Place({ id }: { id: string }) {
  const t = useT();
  const session = useSlice(id, (slice) => slice.session);
  const project = useApp((state) => sessionProject(state, id));
  const plugins = useApp((state) => sessionHost(state, id)?.plugins) ?? [];
  const kind = taskKind(session, project, plugins);
  const iconKey = groupKey(useApp((state) => state.sessions[id]?.hostId), session?.projectId ?? "");
  const emoji = useShell((state) => (kind === "project" ? state.icons[iconKey] : undefined));
  const Icon = kind === "agents" ? Waypoints : Folder;
  return (
    <>
      <span aria-hidden className="flex size-4 shrink-0 items-center justify-center text-xs leading-none">
        {emoji ?? <Icon className={cn("size-3.5", kind === "project" && "fill-accent/20 text-accent")} />}
      </span>
      <span className="min-w-0 flex-1 truncate">{kind === "project" ? project!.name : t(kindLabels[kind])}</span>
    </>
  );
}

/** 说明卡片因为哪个子任务排在这一组，点它打开那个子任务。 */
function ChildNote({ id }: { id: string }) {
  const t = useT();
  const title = useSlice(id, (slice) => slice.session?.title) || t("common.unnamedSession");
  const status = useApp((state) => selectRowStatus(state, id));
  if (status === "idle" || status === "interrupted") return null;
  return (
    <button
      type="button" onClick={() => selectSession(id)}
      className="flex h-6 w-full items-center gap-1 rounded-md px-2 pb-1 text-left text-xs text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
    >
      <span aria-hidden className="mr-0.5 flex w-4 shrink-0 justify-center"><StatusMark status={status} /></span>
      <span className="truncate">{t("statusView.child", { name: title })}</span>
      <span className="shrink-0">{t(childLabels[status])}</span>
    </button>
  );
}

function Card({ card: { id, members, lead } }: { card: StatusCard }) {
  const t = useT();
  const title = useSlice(id, (slice) => slice.session?.title) || t("common.unnamedSession");
  const agent = useTaskAgent(id);
  const selected = useApp((state) => members.includes(state.selectedId ?? ""));
  const status = useApp((state) => selectRowStatus(state, id));
  const short = status in shortLabels ? shortLabels[status as keyof typeof shortLabels] : undefined;
  return (
    <li data-row className={cn("group mb-0.5 rounded-md", selected && "bg-selected")}>
      <TaskActions id={id} pinnable buttonClass="right-1.5 bottom-1.5" inputClass="inset-x-1 bottom-1 h-6.5">
        <TaskTrigger
          id={id} selected={selected}
          className="w-full flex-col gap-0.5 px-2 py-1.5"
        >
          <span className="flex w-full items-center gap-1.5 text-[11.5px] leading-4 text-fg-subtle">
            <Place id={id} />
            {short && <span aria-hidden className={cn("shrink-0", short[1])}>{t(short[0])}</span>}
            <StatusSlot status={status} />
          </span>
          <span
            className={cn(
              "flex w-full items-center gap-2 group-hover:text-fg",
              selected ? "text-fg" : "text-fg-body",
              status === "unread" && !selected && "font-medium text-fg",
            )}
          >
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <HarnessMark name={agent} className={cn("size-4 shrink-0 text-fg-subtle", yieldToMenu)} />
          </span>
        </TaskTrigger>
      </TaskActions>
      {lead !== id && <ChildNote id={lead} />}
    </li>
  );
}

function Group({ name, cards }: { name: StatusGroupKey; cards: StatusCard[] }) {
  const t = useT();
  const foldable = name === "finished";
  const open = useShell((state) => !foldable || state.finishedOpen);
  const selectedId = useApp((state) => state.selectedId);
  // 收起时仍留下当前打开的任务。
  const shown = open ? cards : cards.filter((card) => card.members.includes(selectedId ?? ""));
  const heading = <>{t(`statusView.${name}`)}<span className="text-fg-disabled tabular-nums">{cards.length}</span></>;
  return (
    <section className="mb-2">
      <h3 className="flex h-7 items-center text-xs font-normal text-fg-subtle">
        {foldable ? (
          <button
            type="button" data-row aria-expanded={open} onClick={() => useShell.setState({ finishedOpen: !open })}
            className="flex size-full items-center gap-1.5 rounded-md px-2 text-left outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            {heading}
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </button>
        ) : <span className="flex gap-1.5 px-2">{heading}</span>}
      </h3>
      {shown.length > 0 && <ul>{shown.map((card) => <Card key={card.id} card={card} />)}</ul>}
    </section>
  );
}

/** 所有电脑的任务，按是否需要你处理分组。 */
export function StatusList() {
  const t = useT();
  const order = useApp((state) => state.sessionOrder);
  const connected = useApp((state) => Object.values(state.hosts).some((host) => host.connection.status === "open"));
  const sessions = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  const statuses = useApp(useShallow((state) => order.map((id) => {
    const status = selectRowStatus(state, id);
    return status === "idle" && id === state.justRead ? "unread" : status;
  })));
  const groups = useMemo(() => {
    const status = new Map(order.map((id, index) => [id, statuses[index]!]));
    return groupByStatus(taskTree(order, Object.fromEntries(order.map((id, index) => [id, sessions[index]]))), (id) => status.get(id)!);
  }, [order, sessions, statuses]);
  if (groups.length === 0) return connected && <p className="px-2 pt-1 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>;
  return groups.map((group) => <Group key={group.key} name={group.key} cards={group.cards} />);
}
