// Domo 单独成组，放在侧栏最上面，两种视图共用。
import { useEffect } from "react";
import { DomoAvatar } from "@/components/domo-avatar";
import { LocalMark } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { moodOf } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { mostUrgent } from "@/lib/row-status";
import { idsOf, type TaskNode } from "@/lib/sidebar-groups";
import { openAgent } from "@/state/panels";
import { toggleExpanded, useShell } from "@/state/shell";
import { LOCAL_HOST, selectNeed, sessionHost, sessionOnline, titleOf, useApp, useRowStatus, useRowStatuses } from "@/state/store";
import { Fold } from "./fold";
import { rowEnd, STEP, X0, yieldToActions } from "./row";
import { statusLabels, StatusSlot } from "./status-slot";
import { TaskActions } from "./task-actions";
import { FoldArrow, MoreRow, TaskItem, Time } from "./task-item";
import { TaskTrigger } from "./task-trigger";
import { useUrgent } from "./use-tasks";

const AVATAR = 30;
/** 头像左缘到名字，也是话题的缩进：话题的图标对齐 Domo 的名字。 */
const AGENT_STEP = AVATAR + 8;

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
      {(all ? topics : visible).map((topic) => <TaskItem key={topic.id} node={topic} x={X0 + AGENT_STEP} organize={false} />)}
      {hidden > 0 && <li><MoreRow x={X0 + AGENT_STEP + STEP} open={!!all} hidden={hidden} onToggle={() => toggleExpanded(key)} /></li>}
    </>
  );
}

/** 这一行的状态，和由它得出的头像状态。任务面板上有事等用户决定也算等待；收起时，下面更要紧的状态也标在这里。 */
function useAgentStatus(id: string, note: string | undefined, below: TaskNode[]) {
  const row = useRowStatus(id);
  const failed = useApp((state) => selectNeed(state, id) === "error");
  const urgent = useUrgent(below);
  const own = note === undefined ? row : "waiting";
  const status = mostUrgent([own, urgent]) ?? own;
  // 下面的对话在跑不算 Domo 在工作，只有要用户处理的才算。
  const asked = urgent === "waiting" || urgent === "error";
  return { status, inside: status !== own, mood: moodOf(status === own || asked ? status : own, failed || urgent === "error") };
}

const NONE: TaskNode[] = [];

/** 一个 Domo 占两行，下面是它的话题和原生子助手，默认收起。hidden 是它派出的、没有在别处列出的任务，只有正打开的留一行。 */
function AgentItem({ node: { id, children }, topics = NONE, hidden = NONE, note }: { node: TaskNode; topics?: TaskNode[]; hidden?: TaskNode[]; note?: string }) {
  const t = useT();
  const session = useApp((state) => state.sessions[id]?.session);
  const title = titleOf(session);
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const host = useApp((state) => sessionHost(state, id)?.name);
  const offline = useApp((state) => !sessionOnline(state, id));
  const selected = useApp((state) => state.selectedId === id);
  const summary = useApp((state) => sessionHost(state, id)?.agentTexts[id]);
  const avatar = session?.superAgentSettings?.avatar;
  const image = useApp((state) => avatar?.type === "image" ? sessionHost(state, id)?.avatars[avatar.id] : undefined);
  const dispatched = useApp((state) => state.sessionOrder.filter((item) => state.sessions[item]?.session?.delegatedFrom?.sessionId === id).length);
  const key = `topics:${id}`;
  const open = useShell((state) => !!state.expanded[key]);
  const nodes = [...children, ...topics];
  const { status, inside, mood } = useAgentStatus(id, note, open ? NONE : nodes);
  const statusText = status !== "idle" && t(statusLabels[status]);
  const selectedTopic = useApp((state) => !!state.selectedId && idsOf(topics).includes(state.selectedId));
  // 打开一个话题时让它在侧栏里看得见，之后仍可收起。
  useEffect(() => {
    if (selectedTopic) useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: true } }));
  }, [selectedTopic, key]);

  const text = note ?? summary;
  const count = topics.length ? t("topic.count", { count: topics.length }) : dispatched ? t("sidebar.dispatched", { count: dispatched }) : undefined;
  const board = !topics.length && count;
  const unread = status === "unread" && !inside;
  const x = X0 + AGENT_STEP;
  return (
    <li>
      <TaskActions
        id={id} x={x - STEP} organize={false} top={text || count ? 14 : 23}
        className={cn(offline && "opacity-50", selected && "bg-selected data-open:bg-selected")}
      >
        <TaskTrigger id={id} selected={selected} className="h-11.5 w-full items-center gap-2 pr-2" style={{ paddingLeft: X0 }}>
          <DomoAvatar avatar={avatar} image={image} id={id} mood={mood} size={AVATAR} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={cn(
                "flex h-4.5 items-center text-fg group-data-actions/row:group-hover/row:pr-12 group-data-actions/row:group-has-focus-visible/row:pr-12 group-data-open/row:pr-12",
                unread && !selected && "font-medium",
              )}
            >
              <span className="min-w-12 flex-1 truncate">{title}</span>
              {hostId !== LOCAL_HOST && <span title={host} className={cn(rowEnd, yieldToActions, "block max-w-24 min-w-0 shrink-[99] truncate")}>{host}</span>}
              <span className={cn(rowEnd, yieldToActions, hostId !== LOCAL_HOST && "ml-1.5")}>
                <LocalMark hostId={hostId} />
                {status === "idle" ? <Time id={id} /> : <span aria-hidden className="flex"><StatusSlot status={status} /></span>}
              </span>
              {/* 行尾在悬停和聚焦时让给按钮，读屏另读一份。 */}
              {statusText && <span role="img" aria-label={inside && topics.length ? t("topic.status", { status: statusText }) : statusText} className="absolute size-px" />}
            </span>
            {(text || count) && (
              <span className="flex h-4 items-center text-[11.5px] leading-4 text-fg-subtle">
                {text && <span title={text} className="min-w-0 flex-1 truncate">{text}</span>}
                {/* 派出数能点，占住位置，按钮叠在上面。 */}
                {count && <span className={cn("shrink-0 tabular-nums", text && "ml-2", board && "invisible")}>{count}</span>}
              </span>
            )}
          </span>
        </TaskTrigger>
        {board && (
          <button
            type="button" aria-label={t("sidebar.openBoard", { name: title, count: dispatched })} onClick={() => openAgent(id)}
            className="absolute bottom-1.5 h-4 rounded-sm text-[11.5px] leading-4 text-fg-subtle tabular-nums outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
            style={text ? { right: 8 } : { left: x }}
          >
            {board}
          </button>
        )}
        {nodes.length > 0 && <FoldArrow open={open} label={t(topics.length ? "topic.list" : "sidebar.subtasks", { name: title })} toggle={() => toggleExpanded(key)} top={15} left={-7} />}
      </TaskActions>
      {nodes.length > 0 && (
        <Fold open={open} nodes={nodes} renderKept={(node) => <TaskItem node={node} x={x} organize={false} />}>
          <ul>
            {children.map((child, index) => (
              <TaskItem key={child.id} node={child} x={x} organize={false} line={index < children.length - 1 ? "more" : "last"} lineX={X0 + AVATAR / 2} />
            ))}
            <Topics id={id} topics={topics} />
          </ul>
        </Fold>
      )}
      <Fold open={false} nodes={hidden} renderKept={(node) => <TaskItem node={node} x={x} />}>{null}</Fold>
    </li>
  );
}

/** 显示的电脑上的 Domo。notes 是各任务面板里要用户决定的事，dispatched 是各自派出的、没有在别处列出的任务。没有 Domo 时不显示。 */
export function Agents({ agents, topics, dispatched, notes }: {
  agents: TaskNode[]; topics: Record<string, TaskNode[]>; dispatched?: Record<string, TaskNode[]>; notes: Map<string, string | undefined>;
}) {
  const t = useT();
  if (!agents.length) return null;
  return (
    <section aria-label={t("app.superAgent")}>
      <ul>{agents.map((node) => <AgentItem key={node.id} node={node} topics={topics[node.id]} hidden={dispatched?.[node.id]} note={notes.get(node.id)} />)}</ul>
    </section>
  );
}
