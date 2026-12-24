// 分组的标题行、菜单和收起时的状态。
import type { Group } from "@tenonade/protocol";
import { Archive, Pencil, Pin, Plus, Ungroup } from "lucide-react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { joinList, useT } from "@/i18n";
import { chatGroups, type TaskNode } from "@/lib/sidebar-groups";
import { archiveSessions, groupMembers, newDraft, setPin, updateGroup } from "@/state/actions";
import { toggleFolded, useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { Fold } from "./fold";
import { HALF, HeadRow } from "./row";
import { StatusSlot } from "./status-slot";
import { SnoozeMenu } from "./task-actions";
import { folderName } from "./task-item";
import { useUrgent } from "./use-tasks";

/** 收起时显示里面最要紧的状态。 */
export function Urgent({ open, nodes }: { open: boolean; nodes: TaskNode[] }) {
  const status = useUrgent(nodes);
  return !open && status ? <StatusSlot status={status} /> : null;
}

/** 改名和解散。对话分组和项目分组共用。 */
export function GroupItems({ list, hostId, group, children }: { list: "sessions" | "projects"; hostId: string; group: Group; children?: ReactNode }) {
  const t = useT();
  return (
    <>
      <MenuItem onClick={() => useShell.setState({ naming: { list, hostId, ...group } })}><Pencil className="size-3.5" />{t("task.rename")}</MenuItem>
      {children}
      <MenuSeparator />
      <MenuItem onClick={() => void updateGroup(list, hostId, group.id, null)}><Ungroup className="size-3.5" />{t("group.dissolve")}</MenuItem>
    </>
  );
}

/** 对话分组在这个位置的成员。只有一个时不列标题，在行尾写分组名。 */
export function ChatGroup({ id, tasks, x, foldKey, hostId, draft, renderRow }: {
  id: string; tasks: TaskNode[]; x: number; foldKey: string;
  /** 说明其余成员在哪时，不在这台电脑上的写明电脑名。 */
  hostId: string;
  /** 从标题新建的对话放在哪里。 */
  draft: { hostId: string; projectId?: string };
  /** organize 为 false 的是收起后留下的子对话。 */
  renderRow(node: TaskNode, props: { x: number; note?: string; organize?: boolean }): ReactNode;
}) {
  const t = useT();
  const slices = useApp(useShallow((state) => state.sessionOrder.flatMap((item) => state.sessions[item]?.session?.group?.id === id ? [state.sessions[item]!] : [])));
  const name = chatGroups(slices)[0]?.name ?? "";
  // 还没归到这里的成员在哪：别的项目或分区，或置顶和稍后提醒里。
  const away = useApp(useShallow((state) => slices.filter((slice) => !tasks.some((task) => task.id === slice.id)).map((slice) =>
    slice.hostId === hostId ? folderName(state, slice.id) : `${state.hosts[slice.hostId]?.name} · ${folderName(state, slice.id)}`)));
  const members = useApp(useShallow((state) => groupMembers(state, id)));
  const online = useApp((state) => state.hosts[draft.hostId]?.connection.status === "open");
  const open = useShell((state) => !state.folded[foldKey]);
  if (tasks.length === 1) return <ul>{renderRow(tasks[0]!, { x, note: name })}</ul>;
  return (
    <section aria-label={name}>
      <HeadRow
        level="group" heading="h4" x={x} open={open} onToggle={() => toggleFolded(foldKey)} name={name}
        title={away.length ? t("group.away", { count: away.length, places: joinList([...new Set(away)]) }) : undefined}
        after={<span className="ml-1.5 text-xs font-normal text-fg-subtle">{tasks.length}</span>}
        end={<Urgent open={open} nodes={tasks} />}
        menu={online ? {
          label: t("group.menu", { name }),
          items: (
            <>
              <MenuItem onClick={() => newDraft({ ...draft, group: { id, name } })}><Plus className="size-3.5" />{t("group.newTask")}</MenuItem>
              <GroupItems list="sessions" hostId={hostId} group={{ id, name }}>
                <MenuItem onClick={() => void setPin(members, "global")}><Pin className="size-3.5" />{t("group.pin")}</MenuItem>
                <SnoozeMenu ids={members} label={t("group.snooze")} />
                <MenuItem onClick={() => void archiveSessions(members)}><Archive className="size-3.5" />{t("group.archive")}</MenuItem>
              </GroupItems>
            </>
          ),
        } : undefined}
      />
      <Fold open={open} nodes={tasks} renderKept={(node, organize) => renderRow(node, { x: x + HALF, organize })}>
        <ul>{tasks.map((task) => renderRow(task, { x: x + HALF }))}</ul>
      </Fold>
    </section>
  );
}
