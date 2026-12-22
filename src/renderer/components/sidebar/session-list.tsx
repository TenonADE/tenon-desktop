import { ChevronRight, Folder, FolderOpen, Pin, Plus, Waypoints } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { foldTasks, groupTasks, type TaskGroup } from "@/lib/sidebar-groups";
import { newDraft, setMockOnline } from "@/state/actions";
import { groupKey, toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import { hostName, LOCAL_HOST, selectRowStatus, useApp } from "@/state/store";
import { Fold } from "./fold";
import { ProjectIcon } from "./project-icon";
import { TaskItem } from "./task-item";

/** 没有项目名的分组叫什么。 */
export const kindLabels = { pinned: "sidebar.pinned", agents: "app.superAgent", scratch: "sessions.noProject", other: "sessions.other" } as const;

/** 等你处理和正在做的任务，不会被“再显示 N 个”藏起来。 */
const BUSY: RowStatus[] = ["waiting", "running", "background", "starting"];

function Group({ hostId, group, keep }: { hostId: string; group: TaskGroup; keep: Set<string> }) {
  const t = useT();
  const key = groupKey(hostId, group.key);
  const open = useShell((state) => !state.folded[key]);
  const all = useShell((state) => state.expanded[key]);
  // 置顶的全部显示。
  const { visible, hidden } = group.kind === "pinned" ? { visible: group.tasks, hidden: 0 } : foldTasks(group.tasks, keep);
  const name = group.kind === "project" ? group.name! : t(kindLabels[group.kind]);
  const project = group.kind === "project";
  const Icon = group.kind === "pinned" ? Pin : group.kind === "agents" ? Waypoints : open ? FolderOpen : Folder;
  return (
    <section>
      <div data-row className="group relative mb-0.5 flex h-7.5 items-center rounded-md pr-1 pl-0.5">
        {project ? <ProjectIcon storeKey={key} name={name} open={open} /> : (
          <span className="flex size-6 shrink-0 items-center justify-center text-fg-subtle"><Icon aria-hidden className="size-4" /></span>
        )}
        <h3 className="h-full min-w-0 flex-1 font-normal">
          <button
            type="button"
            aria-label={project ? t("sidebar.project", { name }) : name}
            aria-expanded={open}
            onClick={() => toggleFolded(key)}
            className="flex size-full items-center gap-1.5 rounded-md px-1 text-left text-fg-body outline-none group-hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            <span className="truncate">{name}</span>
            <ChevronRight className={cn("size-3.5 shrink-0 text-fg-subtle transition-[transform,opacity]", open && "rotate-90 opacity-0 group-hover:opacity-100")} />
          </button>
        </h3>
        {project && (
          <Tooltip content={t("sidebar.newTaskIn")} side="right">
            <button
              type="button"
              aria-label={t("sidebar.newTaskIn")}
              onClick={() => newDraft({ hostId, projectId: group.key })}
              className="flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted opacity-0 outline-none group-hover:opacity-100 hover:bg-selected hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus"
            >
              <Plus className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </div>
      <Fold open={open}>
        <ul>{(all ? group.tasks : visible).map((task) => <TaskItem key={task.id} node={task} />)}</ul>
        {group.tasks.length === 0 && !group.pinnedAway && <p className="flex h-7 items-center pl-7.5 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
        {hidden > 0 && (
          <button
            type="button" data-row onClick={() => toggleExpanded(key)}
            className="mb-0.5 flex h-7 w-full items-center rounded-md pl-7.5 text-[12.5px] text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            {all ? t("sidebar.showLess") : t("sidebar.showMore", { count: hidden })}
          </button>
        )}
      </Fold>
    </section>
  );
}

function HostGroups({ hostId, label }: { hostId: string; label: boolean }) {
  const t = useT();
  const host = useApp((state) => state.hosts[hostId]);
  const mock = useApp((state) => state.mock);
  const projects = host?.projects;
  const plugins = host?.plugins;
  const order = useApp(useShallow((state) => state.sessionOrder.filter((id) => state.sessions[id]?.hostId === hostId)));
  const sessions = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  const kept = useApp(useShallow((state) => order.filter((id) => id === state.selectedId || BUSY.includes(selectRowStatus(state, id)))));
  const groups = useMemo(
    () => groupTasks(projects ?? [], order, Object.fromEntries(order.map((id, index) => [id, sessions[index]])), plugins ?? []),
    [projects, order, sessions, plugins],
  );
  const keep = useMemo(() => new Set(kept), [kept]);
  if (!host) return null;
  const online = host.connection.status === "open";
  return (
    <div role="group" aria-label={hostName(host)} className={cn(!online && "opacity-50")}>
      {label && (
        <div className="flex justify-between px-2 py-1 text-xs text-fg-muted">
          <span className="truncate">{hostName(host)}</span>
          {mock && hostId !== LOCAL_HOST ? (
            <button type="button" onClick={() => setMockOnline(hostId, !online)}>{t(online ? "host.mockOffline" : "host.mockOnline")}</button>
          ) : !online && <span>{t("peer.state.offline")}</span>}
        </div>
      )}
      {groups.map((group) => <Group key={group.key} hostId={hostId} group={group} keep={keep} />)}
    </div>
  );
}

export function SessionList() {
  const ids = useApp(useShallow((state) => Object.keys(state.hosts)));
  return ids.map((id) => <HostGroups key={id} hostId={id} label={ids.length > 1} />);
}
