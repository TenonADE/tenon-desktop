// 分组起名、调整项目分组前和归档前的确认，以及自选提醒时间的弹窗。
import type { ReactNode } from "react";
import { TaskAvatar } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { joinList, useT } from "@/i18n";
import { withinTask } from "@/lib/sidebar-groups";
import { inputTime } from "@/lib/snooze";
import { chatsLeaving, confirmArchiveSessions, moveProjects, setChatGroup, snoozeWithUndo, updateGroup } from "@/state/actions";
import { useShell, type ProjectMove } from "@/state/shell";
import { savedGroups, titleOf, useApp } from "@/state/store";

const inputClass = "h-button w-full rounded-md border border-line bg-sunken px-2 outline-none focus:border-focus";

/** 只有一个输入框的弹窗，回车或点“保存”提交。 */
function Ask({ title, onClose, onSubmit, children }: { title: string; onClose(): void; onSubmit(value: string): void; children: ReactNode }) {
  const t = useT();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPopup title={title} className="w-[340px]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get("value")).trim();
            if (!value) return;
            onClose();
            onSubmit(value);
          }}
        >
          {children}
          <div className="mt-4 flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button type="submit" variant="primary">{t("display.save")}</Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** 调整项目分组。会让对话退出跨项目的对话分组时先确认。 */
export function startMove(move: ProjectMove) {
  if (chatsLeaving(useApp.getState(), move).length) useShell.setState({ moving: move });
  else void moveProjects(move);
}

/** 写明有几个对话会退出哪些对话分组。 */
function ConfirmMove({ move }: { move: ProjectMove }) {
  const t = useT();
  const state = useApp();
  const chats = chatsLeaving(state, move);
  const named = (list: "projects" | "sessions", ids: (string | undefined)[]) =>
    joinList(savedGroups(state, list).filter(({ id }) => ids.includes(id)).map(({ name }) => t("group.quoted", { name })));
  const close = () => useShell.setState({ moving: undefined });
  const projects = "dissolve" in move ? [] : state.hosts[move.hostId]?.projects.filter(({ id }) => move.projectIds.includes(id)) ?? [];
  const title = "dissolve" in move ? t("group.dissolveTitle", { group: named("projects", [move.dissolve]) })
    : t("group.leaveTitle", { name: joinList(projects.map(({ name }) => name)), group: named("projects", projects.map(({ group }) => group?.id)) });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPopup title={title} description={t("group.leaving", { count: chats.length, groups: named("sessions", chats.map(({ groupId }) => groupId)) })} className="w-[380px]">
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="primary" onClick={() => { close(); void moveProjects(move); }}>
            {"dissolve" in move ? t("group.dissolve") : move.group ? t("group.moveTo", { name: move.group.name }) : t("group.leave")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** 要归档的一个对话，写明后台命令是它自己的，还是哪个子对话的。 */
function RunningChat({ id }: { id: string }) {
  const t = useT();
  const title = useApp((state) => titleOf(state.sessions[id]?.session));
  const children = useApp((state) => joinList(Object.values(state.sessions).flatMap(({ session }) =>
    session?.background && session.id !== id && withinTask((item) => state.sessions[item]?.session, session.id, id) ? [t("group.quoted", { name: titleOf(session) })] : [])));
  const own = useApp((state) => !!state.sessions[id]?.session?.background);
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <TaskAvatar id={id} size="var(--tn-size-avatar-medium)" />
      <span className="min-w-0">
        <span title={title} className="block truncate text-fg">{title}</span>
        <span className="block text-meta break-words text-fg-subtle">{children && !own ? t("task.childBackground", { names: children }) : t("task.ownBackground")}</span>
      </span>
    </li>
  );
}

/** 归档前确认停掉还在跑的后台命令。 */
function ConfirmArchive({ ids }: { ids: string[] }) {
  const t = useT();
  const close = () => useShell.setState({ archiving: undefined });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPopup title={t("task.stopTitle")} description={t("task.stopDesc")} className="w-[400px]">
        <ul className="quiet-scroll max-h-[40vh] rounded-lg bg-sunken py-1">{ids.map((id) => <RunningChat key={id} id={id} />)}</ul>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" onClick={() => { close(); void confirmArchiveSessions(ids); }}>{t("task.stopArchive")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function SidebarDialogs() {
  const t = useT();
  const naming = useShell((state) => state.naming);
  const moving = useShell((state) => state.moving);
  const snoozing = useShell((state) => state.snoozing);
  const archiving = useShell((state) => state.archiving);
  const now = useApp((state) => state.now);
  if (naming) {
    const known = "group" in naming ? naming.group : undefined;
    return (
      <Ask
        title={t(known ? "group.rename" : "group.createTitle")} onClose={() => useShell.setState({ naming: undefined })}
        onSubmit={(name) => {
          const group = { id: crypto.randomUUID(), name };
          if ("sessionId" in naming) void setChatGroup(naming.sessionId, group);
          else if ("projectIds" in naming) startMove({ ...naming, group });
          else if (name !== naming.group.name) void updateGroup(naming.list, naming.group.id, name);
        }}
      >
        <input name="value" autoFocus aria-label={t("group.name")} placeholder={t("group.name")} defaultValue={known?.name} onFocus={(event) => event.target.select()} className={inputClass} />
      </Ask>
    );
  }
  if (archiving) return <ConfirmArchive ids={archiving} />;
  if (moving) return <ConfirmMove move={moving} />;
  if (snoozing) {
    return (
      <Ask
        title={t("snooze.customTitle")} onClose={() => useShell.setState({ snoozing: undefined })}
        onSubmit={(value) => void snoozeWithUndo(snoozing, new Date(value).getTime())}
      >
        <input
          name="value" type="datetime-local" required autoFocus aria-label={t("snooze.customTitle")}
          min={inputTime(now + 120_000)} defaultValue={inputTime(now + 3_600_000)} className={inputClass}
        />
      </Ask>
    );
  }
  return null;
}
