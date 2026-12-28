// 分组的标题行、菜单和收起时的状态。
import type { Group } from "@tenonade/protocol";
import { ArchiveIcon, PencilSimpleIcon, PlusIcon, PushPinIcon, SelectionSlashIcon } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { joinList, useT } from "@/i18n";
import { folderOf, type TaskNode } from "@/lib/sidebar-groups";
import { archiveSessions, groupMembers, newDraft, setPin, updateGroup } from "@/state/actions";
import { toggleFolded, useShell } from "@/state/shell";
import { groupedChats, isScratch, savedGroups, sessionHost, sessionOnline, sessionProject, useApp } from "@/state/store";
import { Fold } from "./fold";
import { HeadRow, indent } from "./row";
import { StatusSlot } from "./status-slot";
import { SnoozeMenu } from "./task-actions";
import { placeText } from "./task-item";
import { useUrgent } from "./use-tasks";

/** 收起时显示里面最要紧的状态。 */
export function Urgent({ open, nodes }: { open: boolean; nodes: TaskNode[] }) {
  const status = useUrgent(nodes);
  return !open && status ? <StatusSlot status={status} /> : null;
}

/** 改名和解散。对话分组和项目分组共用。 */
export function GroupItems({ list, group, onDissolve, children }: { list: "sessions" | "projects"; group: Group; onDissolve(): void; children?: ReactNode }) {
  const t = useT();
  return (
    <>
      <MenuItem onClick={() => useShell.setState({ naming: { list, group } })}><PencilSimpleIcon className="size-icon" />{t("task.rename")}</MenuItem>
      {children}
      <MenuSeparator />
      <MenuItem onClick={onDissolve}><SelectionSlashIcon className="size-icon" />{t("group.dissolve")}</MenuItem>
    </>
  );
}

/** 对话分组在这个位置的成员，container 是所在的项目或项目分组的折叠键。 */
export function ChatGroup({ id, tasks, x, container, renderRow }: {
  id: string; tasks: TaskNode[]; x: string; container: string;
  /** organize 为 false 的是收起后留下的子对话。 */
  renderRow(node: TaskNode, props: { x: string; organize?: boolean }): ReactNode;
}) {
  const t = useT();
  const name = useApp((state) => savedGroups(state, "sessions").find((group) => group.id === id)?.name ?? "");
  // 不在这里的成员在哪：置顶或稍后提醒里，或者暂时没法放在一起。
  const away = useApp(useShallow((state) => groupedChats(state)
    .filter((chat) => chat.groupId === id && !tasks.some((task) => task.id === chat.id)).map((chat) => placeText(state, chat.id))));
  const members = useApp(useShallow((state) => groupMembers(state, id)));
  // 新对话放在第一个在线成员的项目里。
  const draft = useApp(useShallow((state) => {
    const first = tasks.find((task) => sessionOnline(state, task.id))?.id;
    const project = first && sessionProject(state, first);
    const host = first && sessionHost(state, first);
    return project && host && !isScratch(project) ? { hostId: host.id, projectId: folderOf(host.projects, project).id } : undefined;
  }));
  const foldKey = `${container}/group:${id}`;
  const open = useShell((state) => !state.folded[foldKey]);
  return (
    <section aria-label={name}>
      <HeadRow
        level="group" heading="h4" x={x} open={open} onToggle={() => toggleFolded(foldKey)} name={name}
        title={away.length ? t("group.away", { count: away.length, places: joinList([...new Set(away)]) }) : undefined}
        after={<span className="ml-1.5 text-meta font-normal text-fg-subtle">{tasks.length}</span>}
        end={<Urgent open={open} nodes={tasks} />}
        menu={members.length ? {
          label: t("group.menu", { name }),
          items: (
            <>
              {draft && <MenuItem onClick={() => newDraft({ ...draft, group: { id, name } })}><PlusIcon className="size-icon" />{t("group.newTask")}</MenuItem>}
              <GroupItems list="sessions" group={{ id, name }} onDissolve={() => void updateGroup("sessions", id, null)}>
                <MenuItem onClick={() => void setPin(members, "global")}><PushPinIcon className="size-icon" />{t("group.pin")}</MenuItem>
                <SnoozeMenu ids={members} label={t("group.snooze")} />
                <MenuItem onClick={() => void archiveSessions(members)}><ArchiveIcon className="size-icon" />{t("group.archive")}</MenuItem>
              </GroupItems>
            </>
          ),
        } : undefined}
      />
      <Fold open={open} nodes={tasks} renderKept={(node, organize) => renderRow(node, { x: indent(x, 0.5), organize })}>
        <ul>{tasks.map((task) => renderRow(task, { x: indent(x, 0.5) }))}</ul>
      </Fold>
    </section>
  );
}
