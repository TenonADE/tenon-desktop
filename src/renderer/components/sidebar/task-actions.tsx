import type { Group } from "@tenonade/protocol";
import { AlarmClock, Archive, Ellipsis, MessagesSquare, Pencil, Pin, PinOff, Plus } from "lucide-react";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { useShallow } from "zustand/react/shallow";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Submenu } from "@/components/ui/menu";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { chatGroups, folderOf, pinOf } from "@/lib/sidebar-groups";
import { snoozeChoices, whenText } from "@/lib/snooze";
import { archiveSessions, renameSession, setChatGroup, setPin, snooze } from "@/state/actions";
import { useShell } from "@/state/shell";
import { canGroup, isScratch, isSuperAgent, reminderOf, sessionHost, sessionOnline, sessionProject, useApp, useSlice } from "@/state/store";
import { rowAction, rowActions, STEP } from "./row";
import { previewHandle } from "./task-preview";

/** 就地改名：回车或失焦保存，Esc 取消，空白或没改不保存。 */
function RenameInput({ ref, title, x, onDone }: {
  ref: Ref<HTMLInputElement>; title: string; x: number; onDone(name: string | undefined, byKey: boolean): void;
}) {
  const t = useT();
  const done = useRef(false);
  const finish = (value: string | undefined, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = value?.trim();
    onDone(name && name !== title ? name : undefined, byKey);
  };
  return (
    <input
      ref={ref} autoFocus aria-label={t("task.name")} defaultValue={title} onFocus={(event) => event.target.select()}
      onBlur={(event) => finish(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        finish(event.key === "Enter" ? event.currentTarget.value : undefined, true);
      }}
      className="absolute top-0.5 right-1 z-10 h-6.5 min-w-0 rounded-sm bg-raised px-1.5 text-fg ring-2 ring-focus outline-none"
      style={{ left: x + STEP - 6 }}
    />
  );
}

const PIN_LABELS = { global: "pin.global", device: "pin.device", project: "pin.project" } as const;

/** 三种置顶选一种，再点一次取消。“无项目”的对话没有项目置顶。 */
function PinMenu({ id }: { id: string }) {
  const t = useT();
  const scope = useSlice(id, ({ session }) => pinOf(session)?.scope);
  const host = useApp((state) => sessionHost(state, id)?.name);
  const project = useApp((state) => {
    const own = sessionProject(state, id);
    return own && !isScratch(own) ? folderOf(sessionHost(state, id)!.projects, own).name : undefined;
  });
  return (
    <Submenu icon={<Pin className="size-3.5" />} label={t("task.pin")}>
      {(["global", "device", "project"] as const).map((item) => (item !== "project" || project !== undefined) && (
        <MenuCheckboxItem key={item} checked={scope === item} closeOnClick onCheckedChange={(on) => void setPin([id], on ? item : null)}>
          <span className="max-w-56 truncate">{t(PIN_LABELS[item], { name: (item === "device" ? host : project) ?? "" })}</span>
        </MenuCheckboxItem>
      ))}
    </Submenu>
  );
}

export function SnoozeMenu({ ids, label }: { ids: string[]; label: string }) {
  const t = useT();
  const now = useApp((state) => state.now);
  return (
    <Submenu icon={<AlarmClock className="size-3.5" />} label={label}>
      {snoozeChoices(now).map(({ label: name, at }) => (
        <MenuItem key={name} onClick={() => void snooze(ids, at)}>
          {t(name)}<span className="ml-auto pl-4 text-[11.5px] text-fg-subtle tabular-nums">{whenText(at, now)}</span>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onClick={() => useShell.setState({ snoozing: ids })}>{t("snooze.custom")}</MenuItem>
    </Submenu>
  );
}

function ChatGroupMenu({ id }: { id: string }) {
  const t = useT();
  const hostId = useApp((state) => state.sessions[id]!.hostId);
  const current = useSlice(id, ({ session }) => session?.group);
  const slices = useApp(useShallow((state) => state.sessionOrder.map((item) => state.sessions[item]!)));
  return (
    <GroupMenu
      icon={<MessagesSquare className="size-3.5" />} label={t("group.chats")} groups={chatGroups(slices)} current={current?.id}
      onPick={(group) => void setChatGroup(id, group)} onCreate={() => useShell.setState({ naming: { list: "sessions", hostId, sessionId: id } })}
    />
  );
}

/** 换到别的分组、新建和移出。对话分组和项目分组共用。 */
export function GroupMenu({ icon, label, groups, current, onPick, onCreate }: {
  icon: ReactNode; label: string; groups: Group[]; current?: string; onPick(group: Group | null): void; onCreate(): void;
}) {
  const t = useT();
  return (
    <Submenu icon={icon} label={label}>
      {groups.length > 0 && (
        <>
          <MenuRadioGroup
            value={current ?? ""} onValueChange={(value: string) => {
              const { id, name } = groups.find((group) => group.id === value)!;
              onPick({ id, name });
            }}
          >
            {groups.map((group) => <MenuRadioItem key={group.id} value={group.id} closeOnClick><span className="max-w-56 truncate">{group.name}</span></MenuRadioItem>)}
          </MenuRadioGroup>
          <MenuSeparator />
        </>
      )}
      <MenuItem onClick={onCreate}><Plus className="size-3.5" />{t("group.create")}</MenuItem>
      {current && <MenuItem onClick={() => onPick(null)}>{t("group.leave")}</MenuItem>}
    </Submenu>
  );
}

/** 置顶、稍后提醒和对话分组。旧 daemon 只有全局置顶。 */
function Organize({ id }: { id: string }) {
  const t = useT();
  const supported = useApp((state) => sessionHost(state, id)?.features.sessionOrganization);
  const pinned = useSlice(id, ({ session }) => !!pinOf(session));
  const later = useApp((state) => reminderOf(state, id) === "later");
  const groupable = useApp((state) => canGroup(state, id));
  if (!supported) {
    return (
      <MenuItem onClick={() => void setPin([id], pinned ? null : "global")}>
        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}{t(pinned ? "task.unpin" : "task.pin")}
      </MenuItem>
    );
  }
  return (
    <>
      <PinMenu id={id} />
      {later
        ? <MenuItem onClick={() => void snooze([id], null)}><AlarmClock className="size-3.5" />{t("snooze.cancel")}</MenuItem>
        : <SnoozeMenu ids={[id]} label={t("snooze.title")} />}
      {groupable && <ChatGroupMenu id={id} />}
    </>
  );
}

/** 一行任务和它的按钮：悬停出现归档和“⋯”，右键打开同一个菜单。只读任务和旧版后台服务没有。 */
export function TaskActions({ id, x, organize, className, tail, children }: {
  id: string; x: number;
  /** 顶层任务才能置顶、稍后提醒和分组。 */
  organize: boolean;
  className?: string;
  /** 接在行尾，按钮出现在它左边。 */
  tail?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const session = useSlice(id, (slice) => slice.session);
  const agent = useApp((state) => isSuperAgent(state, id));
  const available = useApp((state) => sessionOnline(state, id) && sessionHost(state, id)?.features.sessionManagement) && session !== undefined && !session.readOnly;
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const title = session?.title || t("common.unnamedSession");
  const show = (next: boolean) => {
    if (next) previewHandle.close();
    setOpen(next);
  };
  return (
    <div
      data-row data-actions={available || undefined} data-open={open || undefined} className={cn("group/row relative mb-px flex items-center rounded-md data-open:bg-hover", className)}
      onContextMenu={(event) => {
        if (!available || renaming) return;
        event.preventDefault();
        show(true);
      }}
    >
      <div className="relative min-w-0 flex-1">
        {children}
        {available && (
          <div className={cn(rowActions, "top-[15px]")}>
            <button type="button" aria-label={t("task.archiveOne", { name: title })} title={t("task.archive")} onClick={() => void archiveSessions([id])} className={rowAction}><Archive /></button>
            <Menu open={open} onOpenChange={show}>
              <MenuTrigger ref={button} aria-label={t("task.menu", { name: title })} className={rowAction}><Ellipsis /></MenuTrigger>
              {/* 改名时焦点交给输入框，不回到按钮。 */}
              <MenuPopup finalFocus={() => input.current ?? true}>
                <MenuItem onClick={() => setRenaming(true)}><Pencil className="size-3.5" />{t("task.rename")}</MenuItem>
                {organize && !agent && !session.topicOf && <Organize id={id} />}
                <MenuSeparator />
                <MenuItem onClick={() => void archiveSessions([id])}><Archive className="size-3.5" />{t("task.archive")}</MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        )}
      </div>
      {tail}
      {renaming && (
        <RenameInput
          ref={input} title={session?.title ?? ""} x={x}
          onDone={(name, byKey) => {
            if (byKey) button.current?.focus();
            setRenaming(false);
            if (name) void renameSession(id, name);
          }}
        />
      )}
    </div>
  );
}
