// Domo 的右侧边栏：上面是它自己，下面是它派出的任务。内容来自协调插件的列表，按固定的分组显示。
import type { PluginAction, PluginViewContent, PluginViewItem } from "@tenonade/protocol";
import { PaperPlaneTiltIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ActionButton } from "@/components/plugins/action-form";
import { ProjectMark } from "@/components/project-avatar";
import { AgentMark } from "@/components/sidebar/agents";
import { rowEnd, yieldToActions } from "@/components/sidebar/row";
import { TaskActions } from "@/components/sidebar/task-actions";
import { MoreRow } from "@/components/sidebar/task-item";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { localized, useT } from "@/i18n";
import { clock } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { VISIBLE } from "@/lib/sidebar-groups";
import type { ViewRef } from "@/state/connections";
import { openTarget } from "@/state/panels";
import { titleOf, useApp, workPlace } from "@/state/store";

type ListContent = Extract<PluginViewContent, { type: "list" }>;
type Group = "needs" | "todo" | "tasks" | "finished";
type Scope = { hostId: string; sessionId: string; view: ViewRef; actions: PluginAction[] };

// 旧版本的电脑没有“未开始”。
const GROUPS: Group[] = ["needs", "tasks", "finished"];

/** 列表有这几个分组才能这样显示，否则按普通列表。什么都没有时显示空状态。 */
export const isTaskBoard = ({ items, groups }: ListContent) => (!items.length && !groups?.length) || GROUPS.every((id) => groups?.some((group) => group.id === id));

const TONE: Partial<Record<NonNullable<PluginViewItem["tone"]>, string>> = {
  waiting: "text-status-waiting", success: "text-status-success", error: "text-status-error",
};

/** 行里文字的左缘：左边距 8、头像、间距 10。 */
const TEXT_X = "calc(8px + var(--tn-size-avatar-medium) + 10px)";

/** 等你决定的第一行写任务名，第二行写要决定什么；未开始的第二行写要求；其余的第二行写状态和摘要。 */
function Row({ item, group, scope: { hostId, sessionId, view, actions } }: { item: PluginViewItem; group: Group; scope: Scope }) {
  const { link, place = {}, status, tone, detail, updatedAt } = item;
  const [where, computer, project, avatar, harness] = useApp(useShallow((state) => {
    const work = workPlace(state, hostId, place);
    const image = work.project?.avatar?.type === "image" ? state.hosts[work.hostId ?? ""]?.avatars[work.project.avatar.id] : undefined;
    return [work.hostId, work.computer, work.project, image, work.harness] as const;
  }));
  const now = useApp((state) => state.now);
  const needs = group === "needs";
  const title = localized(needs && detail !== undefined ? detail : item.title);
  const state = needs || group === "todo" ? undefined : status && localized(status);
  const text = needs ? detail !== undefined && localized(item.title) : detail !== undefined && localized(detail);
  const child = link?.type === "session" && link.sessionId !== sessionId ? link.sessionId : undefined;
  const own = actions.filter(({ id, fields }) => !fields.length && item.actions?.includes(id));
  return (
    <li className="group/item relative">
      <TaskActions id={child ?? ""} x={TEXT_X} organize top="18px">
        <button
          type="button" disabled={!link} onClick={() => openTarget(link!, hostId)}
          className="flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
        >
          <ProjectMark project={project} image={avatar} harness={harness} size="var(--tn-size-avatar-medium)" />
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className={cn("flex items-center group-data-actions/row:group-hover/row:pr-12 group-data-actions/row:group-has-focus-visible/row:pr-12 group-data-open/row:pr-12", own.length > 0 && "group-focus-within/item:pr-24 group-hover/item:pr-24")}>
              <span title={title} className={cn("min-w-0 flex-1 truncate font-semibold", group === "finished" ? "text-fg-body" : "text-fg")}>{title}</span>
              {updatedAt !== undefined && <time dateTime={new Date(updatedAt).toISOString()} className={cn(rowEnd, yieldToActions, own.length > 0 && "group-focus-within/item:hidden group-hover/item:hidden")}>{clock(updatedAt, now)}</time>}
            </span>
            {(state || text) && (
              <span className={cn("line-clamp-2 text-meta wrap-break-word", own.length > 0 && "pr-24", needs ? "text-status-waiting" : "text-fg-muted")}>
                {state && <span className={tone && TONE[tone]}>{state}</span>}{state && text && " · "}{text}
              </span>
            )}
            {(project || computer) && item.place && (
              <span className="flex min-w-0 items-center text-meta text-fg-subtle">
                {project && <><span className="min-w-6 truncate">{project.name}</span><span className="shrink-0 px-1">·</span></>}
                <HostIcon hostId={where} glyph="size-glyph-small" className="mr-1 size-icon-sm text-meta" /><span className="min-w-6 truncate">{computer}</span>
                <LocalMark hostId={where} className="ml-1" />
              </span>
            )}
          </span>
        </button>
      </TaskActions>
      {/* 第二行一直给按钮留位置，悬停时不会换行把这一行顶高。 */}
      {own.length > 0 && (
        <div className="absolute top-1/2 right-2 flex -translate-y-1/2 gap-1 opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100">
          {own.map((action) => <ActionButton key={action.id} hostId={hostId} subject={title} target={{ ...view, itemId: item.id }} action={action} />)}
        </div>
      )}
    </li>
  );
}

function Section({ group, items, scope }: { group: Group; items: PluginViewItem[]; scope: Scope }) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  // 已结束的只先列最近几条。
  const hidden = group === "finished" && items.length > VISIBLE + 1 ? items.length - VISIBLE : 0;
  const title = t(`domo.${group}`);
  return (
    <section aria-label={title}>
      <h3 className={cn("flex h-7 items-center gap-1 px-2 text-meta font-semibold", group === "needs" ? "text-status-waiting" : "text-fg-muted")}>
        {title}<span className="font-normal tabular-nums">{items.length}</span>
      </h3>
      <ul>{(hidden && !all ? items.slice(0, VISIBLE) : items).map((item) => <Row key={item.id} item={item} group={group} scope={scope} />)}</ul>
      {hidden > 0 && <MoreRow x={TEXT_X} open={all} hidden={hidden} onToggle={() => setAll(!all)} />}
    </section>
  );
}

export function DomoTasks({ content: { items }, scope }: { content: ListContent; scope: Scope }) {
  const { sessionId } = scope;
  const t = useT();
  const name = useApp((state) => titleOf(state.sessions[sessionId]?.session));
  const needs = items.filter((item) => item.group === "needs");
  const todo = items.filter((item) => item.group === "todo");
  // 等你决定的已经列在上面，清单里对应的那一行不再重复。
  const tasks = items.filter((item) => item.group === "tasks" && item.tone !== "waiting");
  const failed = tasks.filter((item) => item.tone === "error").length;
  const doing = tasks.length - failed;
  const summary = [
    doing && t("domo.doing", { count: doing }), failed && t("domo.failed", { count: failed }), todo.length && t("domo.unstarted", { count: todo.length }), needs.length && t("domo.waiting", { count: needs.length }),
  ].filter(Boolean).join(t("domo.sep")) || t("domo.quiet");
  return (
    <>
      <div className="flex flex-col items-center px-4 pt-3 pb-1 text-center">
        <AgentMark id={sessionId} size="64px" />
        <h2 title={name} className="mt-2.5 max-w-full truncate text-title">{name}</h2>
        {items.length > 0 && <p className="text-meta text-fg-muted">{summary}</p>}
      </div>
      {!items.length && (
        <div className="flex flex-col items-center gap-1 px-6 py-6 text-center">
          <span aria-hidden className="mb-2 flex size-10 items-center justify-center rounded-full bg-tint text-link"><PaperPlaneTiltIcon className="size-icon-nav" /></span>
          <p className="font-semibold text-fg">{t("domo.empty")}</p>
          <p className="max-w-64 text-meta text-fg-muted">{t("domo.emptyHint")}</p>
        </div>
      )}
      <Section group="needs" items={needs} scope={scope} />
      <Section group="todo" items={todo} scope={scope} />
      <Section group="tasks" items={tasks} scope={scope} />
      <Section group="finished" items={items.filter((item) => item.group === "finished")} scope={scope} />
    </>
  );
}
