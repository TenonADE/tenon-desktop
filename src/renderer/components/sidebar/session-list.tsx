import { DownloadSimpleIcon, FolderPlusIcon, FoldersIcon, NotePencilIcon, PencilSimpleIcon, PlugsIcon, PlusIcon, TrashIcon } from "@/components/ui/icons.gen";
import { startAddProject } from "@/components/computers/directory-dialog";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import {
  foldTasks, folderOf, idsOf, inFolder, inHost, inProjectGroup, SCRATCH, type HostTasks, type ProjectGroup as ProjectGroupTasks, type SidebarTasks, type TaskFolder, type TaskNode,
} from "@/lib/sidebar-groups";
import { newDraft, setMockOnline } from "@/state/actions";
import { groupKey, toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import { canAddProject, canImportSession, LOCAL_HOST, oneComputer, savedGroups, sessionOnline, useApp, useRowStatuses } from "@/state/store";
import { selectedChat } from "@/state/subagents";
import { ChatGroup, GroupItems, Urgent } from "./chat-group";
import { startMove } from "./dialogs";
import { Fold } from "./fold";
import { NeedsYou } from "./needs-you";
import { HeadRow, indent, rowAction, X0 } from "./row";
import { GroupMenu } from "./task-actions";
import { folderName, MoreRow, placeText, TaskItem } from "./task-item";
import { useFolderTasks } from "./use-tasks";

/** 等你处理和正在做的任务，不会被“再显示 N 个”藏起来。 */
const BUSY: RowStatus[] = ["waiting", "running", "background", "starting"];

/** 不在自己项目里显示的对话，行尾写项目名。computer 为真时，不是本机的再写电脑名；outside 是不在自己的电脑下面，离线时置灰。 */
function PlacedTask({ node, computer = false, outside = false, ...row }: { node: TaskNode; x: string; computer?: boolean; outside?: boolean; pin?: boolean; organize?: boolean }) {
  const place = useApp((state) => (computer ? placeText : folderName)(state, node.id));
  const offline = useApp((state) => !sessionOnline(state, node.id));
  return <TaskItem node={node} note={place} dim={outside && offline} {...row} />;
}

/** 项目行的菜单。同一仓库的几个工作树合在一行，各自修改和移除，一起换分组。 */
function ProjectItems({ folder: { hostId, id: folderId, project: main } }: { folder: TaskFolder }) {
  const t = useT();
  const state = useApp();
  const host = state.hosts[hostId]!;
  const online = host.connection.status === "open";
  const members = host.projects.filter((item) => folderOf(host.projects, item).id === folderId);
  const projectIds = members.map(({ id }) => id);
  const current = members.find(({ group }) => group)?.group;
  return (
    <>
      {members.map((project) => (
        <MenuItem key={project.id} onClick={() => useShell.setState({ editing: { hostId, projectId: project.id } })}>
          <PencilSimpleIcon className="size-icon" />{members.length > 1 ? t("project.editOne", { name: project.name }) : t("project.edit")}
        </MenuItem>
      ))}
      {canImportSession(host, main) && (
        <MenuItem onClick={() => useShell.setState({ importing: { hostId, projectId: folderId } })}>
          <DownloadSimpleIcon className="size-icon" />{t("project.import")}
        </MenuItem>
      )}
      {online && host.features.sessionOrganization && (
        <GroupMenu
          icon={<FoldersIcon className="size-icon" />} label={t("group.projects")} groups={savedGroups(state, "projects").filter(({ id }) => id !== current?.id)} current={current}
          onPick={(group) => startMove({ hostId, projectIds, group })} onCreate={() => useShell.setState({ naming: { hostId, projectIds } })}
        />
      )}
      {online && host.features.projectRemoval && (
        <>
          <MenuSeparator />
          {members.map((project) => (
            <MenuItem key={project.id} onClick={() => useShell.setState({ removingProject: { hostId, projectId: project.id } })}>
              <TrashIcon className="size-icon" />{members.length > 1 ? t("project.removeOne", { name: project.name }) : t("project.remove")}
            </MenuItem>
          ))}
        </>
      )}
    </>
  );
}

/** 一个项目：项目置顶、对话分组、其他对话。outside 是不在自己的电脑下面，行尾写电脑名，离线时置灰。 */
function Folder({ folder, x, outside = false }: { folder: TaskFolder; x: string; outside?: boolean }) {
  const t = useT();
  const { hostId, key, project, pins, groups, tasks } = folder;
  const computer = useApp((state) => outside ? state.hosts[hostId]?.name : undefined);
  const offline = useApp((state) => state.hosts[hostId]?.connection.status !== "open");
  const open = useShell((state) => !state.folded[key]);
  const all = useShell((state) => state.expanded[key]);
  const ids = idsOf(tasks);
  const selectedId = useApp(selectedChat);
  const statuses = useRowStatuses(ids);
  const { visible, hidden } = foldTasks(tasks, new Set(ids.filter((id, index) => id === selectedId || BUSY.includes(statuses[index]!))));
  const name = project?.name ?? t(folder.id === SCRATCH ? "sessions.noProject" : "sessions.other");
  const nodes = inFolder(folder);
  const inner = indent(x);
  return (
    <section className={cn(open && "not-last:mb-2", outside && offline && "opacity-50")}>
      <HeadRow
        level="project" x={x} open={open} onToggle={() => toggleFolded(key)}
        icon={<ProjectIcon project={project} open={open} className="size-icon text-ui" />}
        name={name} label={project && t("sidebar.project", { name })} title={project?.path} note={computer}
        end={<>
          {computer && <span className="flex items-center gap-1"><span title={computer} className="max-w-24 truncate">{computer}</span><LocalMark hostId={hostId} /></span>}
          <Urgent open={open} nodes={nodes} />
        </>}
        menu={project && { label: t("project.menu", { name }), items: <ProjectItems folder={folder} /> }}
        actions={project && (
          <Tooltip content={t("sidebar.newTaskIn")} side="right">
            <button type="button" aria-label={t("sidebar.newTaskIn")} onClick={() => newDraft({ hostId, projectId: project.id })} className={rowAction}><PlusIcon /></button>
          </Tooltip>
        )}
      />
      <Fold open={open} nodes={nodes} renderKept={(node, top) => <TaskItem node={node} x={inner} organize={top} />}>
        <ul>{pins.map((task) => <TaskItem key={task.id} node={task} x={inner} pin />)}</ul>
        {groups.map((group) => <ChatGroup key={group.id} {...group} x={inner} container={key} renderRow={(node, props) => <TaskItem key={node.id} node={node} {...props} />} />)}
        <ul>{(all ? tasks : visible).map((task) => <TaskItem key={task.id} node={task} x={inner} />)}</ul>
        {!nodes.length && !folder.moved && <p className="flex h-row items-center text-ui text-fg-subtle" style={{ paddingLeft: indent(inner) }}>{t("sidebar.empty")}</p>}
        {hidden > 0 && <MoreRow x={indent(inner)} open={!!all} hidden={hidden} onToggle={() => toggleExpanded(key)} />}
      </Fold>
    </section>
  );
}

/** 一个项目分组：跨项目的对话分组、各项目。outside 是成员在不同电脑上，放在各台电脑外面。 */
function ProjectGroup({ group, outside = false }: { group: ProjectGroupTasks; outside?: boolean }) {
  const t = useT();
  const { id, name, chats, folders } = group;
  const key = `group:${id}`;
  const open = useShell((state) => !state.folded[key]);
  const online = useApp((state) => folders.some(({ hostId }) => state.hosts[hostId]?.connection.status === "open"));
  const nodes = inProjectGroup(group);
  const x = indent(X0, 0.5);
  return (
    <section aria-label={name}>
      <HeadRow
        level="group" x={X0} open={open} onToggle={() => toggleFolded(key)} name={name}
        after={<span className="ml-1.5 text-meta font-normal text-fg-subtle">{folders.length}</span>}
        end={<Urgent open={open} nodes={nodes} />}
        menu={online ? { label: t("group.menu", { name }), items: <GroupItems list="projects" group={{ id, name }} onDissolve={() => startMove({ dissolve: id })} /> } : undefined}
      />
      <Fold open={open} nodes={nodes} renderKept={(node, top) => <PlacedTask node={node} x={x} computer outside={outside} organize={top} />}>
        {chats.map((chat) => (
          <ChatGroup key={chat.id} {...chat} x={x} container={key} renderRow={(node, props) => <PlacedTask key={node.id} node={node} computer outside={outside} {...props} />} />
        ))}
        {folders.map((folder) => <Folder key={folder.key} folder={folder} x={x} outside={outside} />)}
      </Fold>
    </section>
  );
}

/** 电脑行：折叠、连接状态、添加项目和菜单。只有本机一台时写“项目”，不提电脑，也没有菜单。 */
function HostRow({ hostId, name, alone, open, online, nodes }: { hostId: string; name: string; alone: boolean; open: boolean; online: boolean; nodes: TaskNode[] }) {
  const t = useT();
  const mock = useApp((state) => state.mock);
  const connecting = useApp((state) => state.hosts[hostId]?.connection.status === "connecting");
  const route = useApp((state) => state.hosts[hostId]?.route);
  const tier = useApp((state) => state.hosts[hostId]?.relayTier);
  const canAdd = useApp((state) => canAddProject(state, hostId));
  const remote = hostId !== LOCAL_HOST;
  return (
    <div className={cn(!online && "opacity-60")}>
      <HeadRow
        level="host" heading="h2" x={X0} open={open} onToggle={() => toggleFolded(groupKey(hostId, ""))}
        {...alone ? { name: t("sidebar.projects") }
          : { icon: <HostIcon hostId={hostId} className="size-icon-host max-w-none" />, name, title: name, note: localNote(hostId), after: <LocalMark hostId={hostId} className="ml-1.5" /> }}
        end={<>
          {remote && t(route ? tier ? `relay.tier.${tier}` : `host.via.${route}` : connecting ? "peer.state.connecting" : "peer.state.offline")}
          <Urgent open={open} nodes={nodes} />
        </>}
        actions={canAdd && (
          <Tooltip content={t("project.add")} side="bottom">
            <button type="button" aria-label={alone ? t("project.add") : t("project.addOn", { name })} onClick={() => startAddProject(hostId)} className={rowAction}><FolderPlusIcon /></button>
          </Tooltip>
        )}
        menu={alone ? undefined : {
          label: t("host.menu", { name }),
          items: (
            <>
              <MenuItem onClick={() => useShell.setState({ editing: { hostId } })}><PencilSimpleIcon className="size-icon" />{t("display.edit")}</MenuItem>
              {remote && (
                <>
                  <MenuItem disabled={!online} onClick={() => newDraft({ hostId })}><NotePencilIcon className="size-icon" />{t("host.newTask")}</MenuItem>
                  {mock && (
                    <MenuItem onClick={() => setMockOnline(hostId, !online)}>
                      <PlugsIcon className="size-icon" />{t(online ? "host.mockOffline" : "host.mockOnline")}
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => useShell.setState({ removingHost: hostId })}><TrashIcon className="size-icon" />{t("host.remove")}</MenuItem>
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
function HostGroups({ hostId, tasks }: { hostId: string; tasks: HostTasks }) {
  // 只取要显示的字段，输入草稿和已读位置变化时不重渲染。移除电脑的瞬间可能取不到。
  const name = useApp((state) => state.hosts[hostId]?.name);
  const online = useApp((state) => state.hosts[hostId]?.connection.status === "open");
  const alone = useApp(oneComputer);
  const open = useShell((state) => !state.folded[groupKey(hostId, "")]);
  const nodes = inHost(tasks);
  const t = useT();
  if (name === undefined) return null;
  return (
    <div role="group" aria-label={alone ? t("sidebar.projects") : name}>
      <HostRow hostId={hostId} name={name} alone={alone} open={open} online={online} nodes={nodes} />
      <div className={cn(!online && "opacity-50")}>
        <Fold open={open} nodes={nodes} renderKept={(node, top) => <PlacedTask node={node} x={X0} organize={top} />}>
          {tasks.pins.length > 0 && <ul>{tasks.pins.map((task) => <PlacedTask key={task.id} node={task} x={X0} pin />)}</ul>}
          {tasks.groups.map((group) => <ProjectGroup key={group.id} group={group} />)}
          <div className="not-first:mt-2">{tasks.folders.map((folder) => <Folder key={folder.key} folder={folder} x={X0} />)}</div>
        </Fold>
      </div>
    </div>
  );
}

/** 按项目：“需要你”和全局置顶接在 Domo 下面，然后是跨电脑的项目分组和勾选显示的电脑，本机在最上。 */
export function SessionList({ tasks, needs }: { tasks: SidebarTasks; needs: string[] }) {
  const { agents, pinned } = tasks;
  const { shared, hosts } = useFolderTasks(tasks);
  return (
    <div className="flex flex-col gap-3.5">
      {/* 上面有 Domo 时，空着也留出和下面的间距。 */}
      <div className={cn(!agents.length && "empty:hidden")}>
        <NeedsYou ids={needs} />
        {pinned.length > 0 && <ul>{pinned.map((node) => <PlacedTask key={node.id} node={node} x={X0} outside pin />)}</ul>}
      </div>
      {shared.length > 0 && <div>{shared.map((group) => <ProjectGroup key={group.id} group={group} outside />)}</div>}
      {Object.entries(hosts).map(([id, host]) => <HostGroups key={id} hostId={id} tasks={host} />)}
    </div>
  );
}
