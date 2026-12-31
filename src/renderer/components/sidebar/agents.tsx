// Domo 单独成组，放在侧栏最上面，两种视图共用。
import { useEffect, useState, type ReactNode } from "react";
import { DomoAvatar } from "@/components/domo-avatar";
import { ChatPlusIcon, PlusIcon, SlidersIcon } from "@/components/ui/icons.gen";
import { Menu, MenuItem, MenuPopup, useContextMenu } from "@/components/ui/menu";
import { LocalMark } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useNewAgent } from "@/components/use-super-agent";
import { useT } from "@/i18n";
import { moodOf } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { codexText } from "@/lib/text";
import { mostUrgent } from "@/lib/row-status";
import { idsOf, type TaskNode } from "@/lib/sidebar-groups";
import { newTopic, openSuperAgentSettings } from "@/state/actions";
import { toggleExpanded, useShell } from "@/state/shell";
import { LOCAL_HOST, selectNeed, sessionHost, sessionOnline, titleOf, useApp, useRowStatus, useRowStatuses, useSessionAvatar } from "@/state/store";
import { selectedChat } from "@/state/subagents";
import { Fold } from "./fold";
import { useNeeds } from "./needs-you";
import { Chevron, indent, rowAction, rowActions, rowEnd, TALL_X, X0, yieldToActions } from "./row";
import { statusLabels, StatusSlot } from "./status-slot";
import { MoreRow, TaskItem, Time } from "./task-item";
import { previewHandle } from "./task-preview";
import { TaskTrigger } from "./task-trigger";
import { useUrgent } from "./use-tasks";

const X = TALL_X;

/** 展开后先列这么多个话题。 */
const TOPICS = 3;

/** 话题，前几个之外的点了再列。正打开的和在进行的不收起。 */
function Topics({ id, topics }: { id: string; topics: TaskNode[] }) {
  const key = `topics:${id}/all`;
  const all = useShell((state) => state.expanded[key]);
  const selectedId = useApp(selectedChat);
  const statuses = useRowStatuses(topics.map((topic) => topic.id));
  const visible = topics.filter((topic, index) => index < TOPICS || topic.id === selectedId || !["idle", "unread", "interrupted"].includes(statuses[index]!));
  const hidden = topics.length - visible.length;
  return (
    <>
      {(all ? topics : visible).map((topic) => <TaskItem key={topic.id} node={topic} x={X} organize={false} />)}
      {hidden > 0 && <li><MoreRow x={indent(X)} open={!!all} hidden={hidden} onToggle={() => toggleExpanded(key)} /></li>}
    </>
  );
}

const NONE: TaskNode[] = [];

/** 这一行的状态，和由它得出的头像状态。任务面板上有事等用户决定也算等待；收起时，下面更要紧的状态也标在这里。 */
export function useAgentStatus(id: string, note: string | undefined, below = NONE) {
  const row = useRowStatus(id);
  const failed = useApp((state) => selectNeed(state, id) === "error");
  const urgent = useUrgent(below);
  const own = note === undefined ? row : "waiting";
  const status = mostUrgent([own, urgent]) ?? own;
  // 下面的对话在跑不算 Domo 在工作，只有要用户处理的才算。
  const asked = urgent === "waiting" || urgent === "error";
  return { status, inside: status !== own, mood: moodOf(status === own || asked ? status : own, failed || urgent === "error") };
}

/** 单独显示的 Domo 头像，状态和侧栏里那一行相同，下级任务的状态不算。 */
export function AgentMark({ id, size }: { id: string; size: string }) {
  const avatar = useSessionAvatar(id);
  const { rows } = useNeeds();
  const { mood } = useAgentStatus(id, rows.find((row) => row.id === id)?.note);
  return <DomoAvatar {...avatar} id={id} mood={mood} size={size} />;
}

/** Domo 专属的行操作：悬停显示开话题和设置按钮，右键打开同一组操作，不提供改名和归档。 */
function AgentActions({ id, canOpenTopic, className, top, children }: {
  id: string;
  canOpenTopic: boolean;
  className?: string;
  /** 按钮的中线，默认居中。 */
  top?: string;
  children: ReactNode;
}) {
  const t = useT();
  const menu = useContextMenu();
  const [fallback, setFallback] = useState<HTMLDivElement>();
  const { open } = menu;
  const show = (next: boolean) => {
    if (next) previewHandle.close();
    menu.onOpenChange(next);
  };
  return (
    <div
      data-row data-actions data-open={open || undefined}
      className={cn("group/row relative mb-px rounded-md data-open:bg-hover", className)}
      onContextMenu={(event) => {
        previewHandle.close();
        // 键盘触发右键菜单时没有坐标，回退到整行作为锚点。
        setFallback(event.currentTarget);
        menu.onContextMenu(event);
      }}
    >
      {children}
      <div className={rowActions} style={{ top }}>
        {canOpenTopic && (
          <Tooltip content={t("topic.open")} side="top">
            <button type="button" aria-label={t("topic.open")} onClick={() => newTopic(id)} className={rowAction}><ChatPlusIcon /></button>
          </Tooltip>
        )}
        <Tooltip content={t("agent.title")} side="top">
          <button type="button" aria-label={t("agent.title")} onClick={() => openSuperAgentSettings(id)} className={rowAction}><SlidersIcon /></button>
        </Tooltip>
      </div>
      <Menu open={open} onOpenChange={show}>
        <MenuPopup anchor={menu.anchor ?? fallback}>
          {canOpenTopic && <MenuItem onClick={() => newTopic(id)}><ChatPlusIcon className="size-icon" />{t("topic.open")}</MenuItem>}
          <MenuItem onClick={() => openSuperAgentSettings(id)}><SlidersIcon className="size-icon" />{t("agent.title")}</MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** 一个 Domo 占两行，下面是它的话题，默认收起。它派出的任务在它的右侧边栏里。 */
function AgentItem({ node: { id }, topics = NONE, note }: { node: TaskNode; topics?: TaskNode[]; note?: string }) {
  const t = useT();
  const session = useApp((state) => state.sessions[id]?.session);
  const title = titleOf(session);
  const hostId = useApp((state) => state.sessions[id]?.hostId);
  const host = useApp((state) => sessionHost(state, id)?.name);
  const offline = useApp((state) => !sessionOnline(state, id));
  const canOpenTopic = useApp((state) => {
    const slice = state.sessions[id];
    return !!slice?.session && !slice.session.readOnly && sessionOnline(state, id) && !!sessionHost(state, id)?.features.topics;
  });
  const selected = useApp((state) => selectedChat(state) === id);
  const summary = useApp((state) => sessionHost(state, id)?.activities?.[id]?.text);
  const avatar = useSessionAvatar(id);
  const key = `topics:${id}`;
  const open = useShell((state) => !!state.expanded[key]);
  const { status, inside, mood } = useAgentStatus(id, note, open ? NONE : topics);
  const statusText = status !== "idle" && t(statusLabels[status]);
  const selectedTopic = useApp((state) => idsOf(topics).includes(selectedChat(state) ?? ""));
  // 打开一个话题时让它在侧栏里看得见，之后仍可收起。
  useEffect(() => {
    if (selectedTopic) useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: true } }));
  }, [selectedTopic, key]);

  const text = note ?? codexText(summary ?? "");
  const count = topics.length ? t("topic.count", { count: topics.length }) : undefined;
  return (
    <li>
      <AgentActions
        id={id} canOpenTopic={canOpenTopic} top={text || count ? "30%" : undefined}
        className={cn("grid h-row-tall grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-2", offline && "opacity-50", selected && "bg-selected data-open:bg-selected")}
      >
        {/* 打开对话的按钮铺满两行，第二行的摘要给独立的话题按钮让出一列。 */}
        <TaskTrigger id={id} selected={selected} className="col-span-full row-span-full grid grid-cols-subgrid grid-rows-subgrid pr-2" style={{ paddingLeft: X0 }}>
          <span className="row-span-2 mr-2.5 self-center"><DomoAvatar {...avatar} id={id} mood={mood} size="var(--tn-size-avatar)" /></span>
          <span className={cn(
            "col-span-2 flex min-w-0 items-center text-fg",
            canOpenTopic
              ? "group-data-actions/row:group-hover/row:pr-12 group-data-actions/row:group-has-focus-visible/row:pr-12 group-data-open/row:pr-12"
              : "group-data-actions/row:group-hover/row:pr-6 group-data-actions/row:group-has-focus-visible/row:pr-6 group-data-open/row:pr-6",
            text || count ? "self-end" : "row-span-2",
          )}>
            <span className="min-w-12 truncate font-semibold">{title}</span>
            <span className="flex-1" />
            {hostId !== LOCAL_HOST && <span title={host} className={cn(rowEnd, yieldToActions, "block max-w-24 min-w-0 shrink-[99] truncate")}>{host}</span>}
            <span className={cn(rowEnd, yieldToActions, hostId !== LOCAL_HOST && "ml-1.5")}>
              <LocalMark hostId={hostId} />
              {status === "idle" ? <Time id={id} clock /> : <span aria-hidden className="flex"><StatusSlot status={status} /></span>}
            </span>
            {/* 行尾在悬停和聚焦时让给按钮，读屏另读一份。 */}
            {statusText && <span role="img" aria-label={inside && topics.length ? t("topic.status", { status: statusText }) : statusText} className="absolute size-px" />}
          </span>
          {text && <span title={text} className="min-w-0 self-start truncate pt-0.5 text-meta text-fg-subtle">{text}</span>}
        </TaskTrigger>
        {count && (
          <button
            type="button" aria-label={t("topic.list", { name: title })} aria-expanded={open} onClick={() => toggleExpanded(key)}
            className="col-start-3 row-start-2 mx-1 mt-0.5 flex items-center gap-1 self-start rounded-sm px-1 pb-1 text-meta whitespace-nowrap text-fg-subtle tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
          >
            <span>{count}</span><Chevron open={open} className="size-2.5" />
          </button>
        )}
      </AgentActions>
      {topics.length > 0 && (
        <Fold open={open} nodes={topics} renderKept={(node) => <TaskItem node={node} x={X} organize={false} />}>
          <ul><Topics id={id} topics={topics} /></ul>
        </Fold>
      )}
    </li>
  );
}

/** 显示的电脑上的 Domo。notes 是各任务面板里要用户决定的事。 */
export function Agents({ agents, topics, notes }: { agents: TaskNode[]; topics: Record<string, TaskNode[]>; notes: Map<string, string | undefined> }) {
  const t = useT();
  const newAgent = useNewAgent();
  if (!agents.length && !newAgent) return null;
  return (
    <section aria-label={t("app.superAgent")} className="-mx-1 mb-1.5 border-b border-line-subtle px-1 pb-1.5">
      <div className="flex h-row items-center justify-between pr-1.5 pl-2">
        <h2 className="text-title font-semibold text-fg">{t("app.superAgent")}</h2>
        {newAgent && (
          <Tooltip content={t("app.newSuperAgent")} side="right">
            <button type="button" aria-label={t("app.newSuperAgent")} onClick={newAgent} className={rowAction}><PlusIcon /></button>
          </Tooltip>
        )}
      </div>
      {agents.length ? (
        <ul>{agents.map((node) => <AgentItem key={node.id} node={node} topics={topics[node.id]} note={notes.get(node.id)} />)}</ul>
      ) : (
        <button
          type="button" data-row onClick={newAgent}
          className="relative flex min-h-row-tall w-full items-center gap-2.5 rounded-md px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
        >
          <DomoAvatar id="first" mood="idle" size="var(--tn-size-avatar)" />
          <span className="flex min-w-0 flex-col">
            <span className="text-ui font-semibold text-fg">{t("app.firstAgent")}</span>
            <span className="text-meta text-fg-subtle">{t("app.firstAgentHint")}</span>
          </span>
        </button>
      )}
    </section>
  );
}
