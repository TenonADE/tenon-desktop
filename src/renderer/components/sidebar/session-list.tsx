import { FolderPlus, Folders, Pencil, Plus, SquarePen, Trash2, Unplug } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Group } from "@tenonade/protocol";
import { startAddProject } from "@/components/computers/directory-dialog";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { FolderIcon, HostIcon, LocalMark, localNote, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { foldTasks, folderOf, groupTasks, idsOf, membersOf, SCRATCH, type SidebarTasks, type TaskFolder, type TaskNode } from "@/lib/sidebar-groups";
import { newDraft, setMockOnline, setProjectGroup } from "@/state/actions";
import { groupKey, toggleExpanded, toggleFolded, useShell, useShownHosts } from "@/state/shell";
import { canAddProject, LOCAL_HOST, sessionHost, useApp, useRowStatuses } from "@/state/store";
import { Agents } from "./agents";
import { ChatGroup, GroupItems, Urgent } from "./chat-group";
import { Fold } from "./fold";
import { NeedsYou } from "./needs-you";
import { HALF, HeadRow, rowAction, STEP, X0 } from "./row";
import { GroupMenu } from "./task-actions";
import { folderName, MoreRow, TaskItem } from "./task-item";
import { useSessions } from "./use-tasks";

/** 等你处理和正在做的任务，不会被“再显示 N 个”藏起来。 */
const BUSY: RowStatus[] = ["waiting", "running", "background", "starting"];

/** 不在自己项目里显示的对话，行尾写项目名。 */
function PlacedTask({ node, x, pin, organize, dim }: { node: TaskNode; x: number; pin?: boolean; organize?: boolean; dim?: boolean }) {
  const folder = useApp((state) => folderName(state, node.id));
  return <TaskItem node={node} x={x} note={folder} pin={pin} organize={organize} dim={dim} />;
}

/** 全局置顶。电脑离线时置灰。 */
function Pinned({ node }: { node: TaskNode }) {
  const offline = useApp((state) => sessionHost(state, node.id)?.connection.status !== "open");
  return <PlacedTask node={node} x={X0} pin dim={offline} />;
}

/** 项目行的菜单。同一仓库的几个工作树合在一行，各自修改和移除，一起换分组。 */
function ProjectItems({ hostId, folder }: { hostId: string; folder: TaskFolder }) {
  const t = useT();
  const host = useApp((state) => state.hosts[hostId]!);
  const online = host.connection.status === "open";
  const members = host.projects.filter((item) => folderOf(host.projects, item).id === folder.key);
  const groups = [...new Map(host.projects.flatMap(({ group }) => group ? [[group.id, group]] : [])).values()];
  return (
    <>
      {members.map((project) => (
        <MenuItem key={project.id} onClick={() => useShell.setState({ editing: { hostId, projectId: project.id } })}>
          <Pencil className="size-3.5" />{members.length > 1 ? t("display.editOne", { name: project.name }) : t("display.edit")}
        </MenuItem>
      ))}
      {online && host.features.sessionOrganization && (
        <GroupMenu
          icon={<Folders className="size-3.5" />} label={t("group.projects")} groups={groups} current={folder.group?.id}
          onPick={(group) => void setProjectGroup(hostId, members.map(({ id }) => id), group)}
          onCreate={() => useShell.setState({ naming: { list: "projects", hostId, projectIds: members.map(({ id }) => id) } })}
        />
      )}
      {online && host.features.projectRemoval && (
        <>
          <MenuSeparator />
          {members.map((project) => (
            <MenuItem key={project.id} onClick={() => useShell.setState({ removingProject: { hostId, projectId: project.id } })}>
              <Trash2 className="size-3.5" />{members.length > 1 ? t("project.removeOne", { name: project.name }) : t("project.remove")}
            </MenuItem>
          ))}
        </>
      )}
    </>
  );
}

const nodesOf = (folder: TaskFolder) => [...folder.pins, ...membersOf(folder)];

/** 一个项目：项目置顶、对话分组、其他对话。 */
function Folder({ hostId, folder, x }: { hostId: string; folder: TaskFolder; x: number }) {
  const t = useT();
  const { project, pins, groups, tasks } = folder;
  const key = groupKey(hostId, folder.key);
  const open = useShell((state) => !state.folded[key]);
  const all = useShell((state) => state.expanded[key]);
  const ids = idsOf(tasks);
  const selectedId = useApp((state) => state.selectedId);
  const statuses = useRowStatuses(ids);
  const { visible, hidden } = foldTasks(tasks, new Set(ids.filter((id, index) => id === selectedId || BUSY.includes(statuses[index]!))));
  const name = project?.name ?? t(folder.key === SCRATCH ? "sessions.noProject" : "sessions.other");
  const nodes = nodesOf(folder);
  const inner = x + STEP;
  return (
    <section className={cn(open && "not-last:mb-2")}>
      <HeadRow
        level="project" x={x} open={open} onToggle={() => toggleFolded(key)}
        icon={project ? <ProjectIcon icon={project.icon} open={open} className="size-3.5! text-[13px]" /> : <FolderIcon open={open} className="size-3.5!" />}
        name={name} label={project && t("sidebar.project", { name })} title={project?.path}
        end={<Urgent open={open} nodes={nodes} />}
        menu={project && { label: t("project.menu", { name }), items: <ProjectItems hostId={hostId} folder={folder} /> }}
        actions={project && (
          <Tooltip content={t("sidebar.newTaskIn")} side="right">
            <button type="button" aria-label={t("sidebar.newTaskIn")} onClick={() => newDraft({ hostId, projectId: project.id })} className={rowAction}><Plus /></button>
          </Tooltip>
        )}
      />
      <Fold open={open} nodes={nodes} renderKept={(node, top) => <TaskItem node={node} x={inner} organize={top} />}>
        <ul>{pins.map((task) => <TaskItem key={task.id} node={task} x={inner} pin />)}</ul>
        {groups.map((group) => (
          <ChatGroup
            key={group.id} {...group} x={inner} foldKey={`${key}/group:${group.id}`} hostId={hostId} draft={{ hostId, projectId: project?.id }}
            renderRow={(node, props) => <TaskItem key={node.id} node={node} {...props} />}
          />
        ))}
        <ul>{(all ? tasks : visible).map((task) => <TaskItem key={task.id} node={task} x={inner} />)}</ul>
        {!nodes.length && !folder.moved && <p className="flex h-7.5 items-center text-[12.5px] text-fg-subtle" style={{ paddingLeft: inner + STEP }}>{t("sidebar.empty")}</p>}
        {hidden > 0 && <MoreRow x={inner + STEP} open={!!all} hidden={hidden} onToggle={() => toggleExpanded(key)} />}
      </Fold>
    </section>
  );
}

function ProjectGroup({ hostId, group, folders }: { hostId: string; group: Group; folders: TaskFolder[] }) {
  const t = useT();
  const key = groupKey(hostId, `group:${group.id}`);
  const open = useShell((state) => !state.folded[key]);
  const online = useApp((state) => state.hosts[hostId]?.connection.status === "open");
  const nodes = folders.flatMap(nodesOf);
  return (
    <section aria-label={group.name}>
      <HeadRow
        level="group" x={X0} open={open} onToggle={() => toggleFolded(key)} name={group.name}
        after={<span className="ml-1.5 text-xs font-normal text-fg-subtle">{folders.length}</span>}
        end={<Urgent open={open} nodes={nodes} />}
        menu={online ? { label: t("group.menu", { name: group.name }), items: <GroupItems list="projects" hostId={hostId} group={group} /> } : undefined}
      />
      <Fold open={open} nodes={nodes} renderKept={(node, top) => <PlacedTask node={node} x={X0 + HALF} organize={top} />}>
        {folders.map((folder) => <Folder key={folder.key} hostId={hostId} folder={folder} x={X0 + HALF} />)}
      </Fold>
    </section>
  );
}

/** 电脑行：折叠、连接状态、添加项目和菜单。 */
function HostRow({ hostId, name, open, online, nodes }: { hostId: string; name: string; open: boolean; online: boolean; nodes: TaskNode[] }) {
  const t = useT();
  const mock = useApp((state) => state.mock);
  const connecting = useApp((state) => state.hosts[hostId]?.connection.status === "connecting");
  const route = useApp((state) => state.hosts[hostId]?.route);
  const canAdd = useApp((state) => canAddProject(state, hostId));
  const remote = hostId !== LOCAL_HOST;
  return (
    <div className={cn(!online && "opacity-60")}>
      <HeadRow
        level="host" heading="h2" x={X0} open={open} onToggle={() => toggleFolded(groupKey(hostId, ""))}
        icon={<HostIcon hostId={hostId} />} name={name} title={name} note={localNote(hostId)} after={<LocalMark hostId={hostId} className="ml-1.5" />}
        end={<>
          {remote && t(route ? `host.via.${route}` : connecting ? "peer.state.connecting" : "peer.state.offline")}
          <Urgent open={open} nodes={nodes} />
        </>}
        actions={canAdd && (
          <Tooltip content={t("project.add")} side="bottom">
            <button type="button" aria-label={t("project.addOn", { name })} onClick={() => startAddProject(hostId)} className={rowAction}><FolderPlus /></button>
          </Tooltip>
        )}
        menu={{
          label: t("host.menu", { name }),
          items: (
            <>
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
            </>
          ),
        }}
      />
    </div>
  );
}

/** 一台电脑：机器置顶、项目分组、没分组的项目。 */
function HostGroups({ hostId, pinned, later, tasks }: { hostId: string } & Pick<SidebarTasks, "pinned" | "later" | "tasks">) {
  // 只取要显示的字段，输入草稿和已读位置变化时不重渲染。移除电脑的瞬间可能取不到。
  const name = useApp((state) => state.hosts[hostId]?.name);
  const online = useApp((state) => state.hosts[hostId]?.connection.status === "open");
  const projects = useApp((state) => state.hosts[hostId]?.projects);
  const open = useShell((state) => !state.folded[groupKey(hostId, "")]);
  const order = useApp(useShallow((state) => state.sessionOrder.filter((id) => state.sessions[id]?.hostId === hostId)));
  const sessions = useSessions(order);
  const [own, groups] = useMemo(() => {
    const here = (nodes: TaskNode[]) => nodes.filter(({ id }) => id in sessions);
    return [here(tasks), groupTasks(projects ?? [], here(tasks), sessions, here([...pinned, ...later]))];
  }, [projects, tasks, pinned, later, sessions]);
  if (name === undefined) return null;
  return (
    <div role="group" aria-label={name}>
      <HostRow hostId={hostId} name={name} open={open} online={online} nodes={own} />
      <div className={cn(!online && "opacity-50")}>
        <Fold open={open} nodes={own} renderKept={(node, top) => <PlacedTask node={node} x={X0} organize={top} />}>
          {groups.pins.length > 0 && <ul>{groups.pins.map((task) => <PlacedTask key={task.id} node={task} x={X0} pin />)}</ul>}
          {groups.groups.map(({ group, folders }) => <ProjectGroup key={group.id} hostId={hostId} group={group} folders={folders} />)}
          <div className="not-first:mt-2">{groups.folders.map((folder) => <Folder key={folder.key} hostId={hostId} folder={folder} x={X0} />)}</div>
        </Fold>
      </div>
    </div>
  );
}

/** 按文件夹：总管、“需要你”和全局置顶合成一组，然后是勾选显示的电脑，本机在最上。 */
export function SessionList({ agents, topics, pinned, later, tasks }: SidebarTasks) {
  const shown = useShownHosts();
  return (
    <div className="flex flex-col gap-5">
      <div className="empty:hidden">
        <Agents agents={agents} topics={topics} x={X0} />
        <NeedsYou />
        {pinned.length > 0 && <ul>{pinned.map((node) => <Pinned key={node.id} node={node} />)}</ul>}
      </div>
      {shown.map((id) => <HostGroups key={id} hostId={id} pinned={pinned} later={later} tasks={tasks} />)}
    </div>
  );
}
