import { ChevronRight, Ellipsis, FolderPlus, Pencil, Pin, Plus, SquarePen, Trash2, Unplug } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { startAddProject } from "@/components/computers/directory-dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { FolderIcon, HostIcon, LocalMark, localNote, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { foldTasks, folderOf, groupTasks, type TaskGroup } from "@/lib/sidebar-groups";
import { newDraft, setMockOnline } from "@/state/actions";
import { groupKey, toggleExpanded, toggleFolded, useShell, useShownHosts } from "@/state/shell";
import { canAddProject, LOCAL_HOST, useApp, useRowStatuses } from "@/state/store";
import { Fold } from "./fold";
import { TaskItem } from "./task-item";

/** 没有项目名的分组叫什么。 */
const kindLabels = { pinned: "sidebar.pinned", scratch: "sessions.noProject", other: "sessions.other" } as const;

/** 等你处理和正在做的任务，不会被“再显示 N 个”藏起来。 */
const BUSY: RowStatus[] = ["waiting", "running", "background", "starting"];

const hostButton =
  "flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted opacity-0 outline-none group-hover:opacity-100 hover:bg-selected hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus data-popup-open:bg-selected data-popup-open:opacity-100";

/** 项目行的菜单。同一仓库的几个工作树合在一行，各自修改和移除。 */
function ProjectMenu({ hostId, projectId, name, removable }: { hostId: string; projectId: string; name: string; removable: boolean }) {
  const t = useT();
  const projects = useApp((state) => state.hosts[hostId]?.projects);
  const folder = projects?.filter((project) => folderOf(projects, project).id === projectId) ?? [];
  return (
    <Menu>
      <MenuTrigger aria-label={t("project.menu", { name })} className={hostButton}><Ellipsis className="size-4" /></MenuTrigger>
      <MenuPopup align="end">
        {folder.map((project) => (
          <MenuItem key={project.id} onClick={() => useShell.setState({ editing: { hostId, projectId: project.id } })}>
            <Pencil className="size-3.5" />{folder.length > 1 ? t("display.editOne", { name: project.name }) : t("display.edit")}
          </MenuItem>
        ))}
        {removable && folder.map((project) => (
          <MenuItem key={project.id} onClick={() => useShell.setState({ removingProject: { hostId, projectId: project.id } })}>
            <Trash2 className="size-3.5" />{folder.length > 1 ? t("project.removeOne", { name: project.name }) : t("project.remove")}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function Group({ hostId, group, keep }: { hostId: string; group: TaskGroup; keep: Set<string> }) {
  const t = useT();
  const key = groupKey(hostId, group.key);
  const open = useShell((state) => !state.folded[key]);
  const all = useShell((state) => state.expanded[key]);
  // 置顶的全部显示。
  const { visible, hidden } = group.kind === "pinned" ? { visible: group.tasks, hidden: 0 } : foldTasks(group.tasks, keep);
  const name = group.kind === "project" ? group.name! : t(kindLabels[group.kind]);
  const project = useApp((state) => state.hosts[hostId]?.projects.find((item) => item.id === group.key));
  const removable = useApp((state) => {
    const host = state.hosts[hostId];
    return host?.connection.status === "open" && host.features.projectRemoval;
  });
  return (
    <section>
      <div data-row className="group relative mb-0.5 flex h-7.5 items-center rounded-md pr-1 pl-0.5">
        {project ? (
          <button
            type="button" aria-label={t("display.editOf", { name })} onClick={() => useShell.setState({ editing: { hostId, projectId: project.id } })}
            className="flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-focus"
          >
            <ProjectIcon icon={project.icon} open={open} />
          </button>
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center text-fg-subtle">{group.kind === "pinned" ? <Pin aria-hidden className="size-4" /> : <FolderIcon open={open} />}</span>
        )}
        <h3 className="h-full min-w-0 flex-1 font-normal">
          <button
            type="button"
            aria-label={project ? t("sidebar.project", { name }) : name}
            aria-expanded={open}
            onClick={() => toggleFolded(key)}
            className="flex size-full items-center gap-1.5 rounded-md px-1 text-left text-fg-body outline-none group-hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            <span title={project?.path} className="truncate">{name}</span>
            <ChevronRight className={cn("size-3.5 shrink-0 text-fg-subtle transition-[transform,opacity]", open && "rotate-90 opacity-0 group-hover:opacity-100")} />
          </button>
        </h3>
        {project && <ProjectMenu hostId={hostId} projectId={project.id} name={name} removable={!!removable} />}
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

/** 电脑行：折叠、连接状态、添加项目和菜单。 */
function HostRow({ hostId, name, open, online }: { hostId: string; name: string; open: boolean; online: boolean }) {
  const t = useT();
  const mock = useApp((state) => state.mock);
  const connecting = useApp((state) => state.hosts[hostId]?.connection.status === "connecting");
  const route = useApp((state) => state.hosts[hostId]?.route);
  const canAdd = useApp((state) => canAddProject(state, hostId));
  const remote = hostId !== LOCAL_HOST;
  return (
    <div data-row className="group relative mb-0.5 flex h-7.5 items-center rounded-md pr-1">
      <h2 className="h-full min-w-0 flex-1 font-normal">
        <button
          type="button" aria-label={name} aria-description={localNote(hostId)} aria-expanded={open} onClick={() => toggleFolded(groupKey(hostId, ""))}
          className={cn(
            "flex size-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs font-medium text-fg-muted outline-none group-hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset",
            !online && "opacity-60",
          )}
        >
          <HostIcon hostId={hostId} />
          <span title={name} className="truncate">{name}</span>
          <LocalMark hostId={hostId} />
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-fg-subtle transition-transform", open && "rotate-90")} />
        </button>
      </h2>
      {canAdd && (
        <Tooltip content={t("project.add")} side="bottom">
          <button type="button" aria-label={t("project.addOn", { name })} onClick={() => startAddProject(hostId)} className={hostButton}>
            <FolderPlus className="size-3.5" />
          </button>
        </Tooltip>
      )}
      <Menu>
        <MenuTrigger aria-label={t("host.menu", { name })} className={hostButton}><Ellipsis className="size-4" /></MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => useShell.setState({ editing: { hostId } })}><Pencil className="size-3.5" />{t("display.edit")}</MenuItem>
          {remote && (
            <>
              <MenuItem disabled={!online} onClick={() => newDraft({ hostId })}><SquarePen className="size-3.5" />{t("host.newTask")}</MenuItem>
              {mock && (
                <MenuItem onClick={() => setMockOnline(hostId, !online)}>
                  <Unplug className="size-3.5" />{t(online ? "host.mockOffline" : "host.mockOnline")}
                </MenuItem>
              )}
              <MenuItem onClick={() => useShell.setState({ removingHost: hostId })}><Trash2 className="size-3.5" />{t("host.remove")}</MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      {remote && <span className="shrink-0 px-1 text-[11.5px] text-fg-subtle">
        {t(route ? `host.via.${route}` : connecting ? "peer.state.connecting" : "peer.state.offline")}
      </span>}
    </div>
  );
}

function HostGroups({ hostId }: { hostId: string }) {
  // 只取要显示的字段，输入草稿和已读位置变化时不重渲染。移除电脑的瞬间可能取不到。
  const name = useApp((state) => state.hosts[hostId]?.name);
  const online = useApp((state) => state.hosts[hostId]?.connection.status === "open");
  const projects = useApp((state) => state.hosts[hostId]?.projects);
  const plugins = useApp((state) => state.hosts[hostId]?.plugins);
  const open = useShell((state) => !state.folded[groupKey(hostId, "")]);
  const order = useApp(useShallow((state) => state.sessionOrder.filter((id) => state.sessions[id]?.hostId === hostId)));
  const sessions = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  const selectedId = useApp((state) => state.selectedId);
  const statuses = useRowStatuses(order);
  const keep = new Set(order.filter((id, index) => id === selectedId || BUSY.includes(statuses[index]!)));
  const groups = useMemo(
    () => groupTasks(projects ?? [], order, Object.fromEntries(order.map((id, index) => [id, sessions[index]])), plugins ?? []),
    [projects, order, sessions, plugins],
  );
  if (name === undefined) return null;
  return (
    <div role="group" aria-label={name} className="mb-2">
      <HostRow hostId={hostId} name={name} open={open} online={online} />
      <Fold open={open}>
        <div className={cn(!online && "opacity-50")}>
          {groups.map((group) => <Group key={group.key} hostId={hostId} group={group} keep={keep} />)}
        </div>
      </Fold>
    </div>
  );
}

/** 勾选显示的电脑，按电脑、文件夹两层分组，本机在最上。 */
export function SessionList() {
  return useShownHosts().map((id) => <HostGroups key={id} hostId={id} />);
}
