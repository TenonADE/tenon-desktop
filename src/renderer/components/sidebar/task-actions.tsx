import type { Group } from "@tenonade/protocol";
import { AlarmIcon, AlarmSlashIcon, ArchiveIcon, CheckIcon, DotsThreeIcon, ListChecksIcon, PencilSimpleIcon, PlusIcon, PushPinIcon, PushPinSlashIcon } from "@/components/ui/icons.gen";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Submenu, useContextMenu } from "@/components/ui/menu";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { folderOf, pinOf } from "@/lib/sidebar-groups";
import { snoozeChoices, whenText } from "@/lib/snooze";
import { archiveSessions, markSessionsRead, renameSession, setChatGroup, setPin, snooze, snoozeWithUndo } from "@/state/actions";
import { useShell } from "@/state/shell";
import { agentBehind, hasUnreadReply, isScratch, isSuperAgent, joinableGroups, oneComputer, reminderOf, selectNeed, sessionHost, sessionOnline, sessionProject, useApp, useSlice } from "@/state/store";
import { rowAction, rowActions } from "./row";
import { previewHandle } from "./task-preview";

/** 就地改名：回车或失焦保存，Esc 取消，空白或没改不保存。 */
function RenameInput({ ref, title, x, onDone }: {
  ref: Ref<HTMLInputElement>; title: string; x: string; onDone(name: string | undefined, byKey: boolean): void;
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
      className="absolute top-0.5 right-1 z-10 h-[calc(var(--tn-size-row)-4px)] min-w-0 rounded-sm bg-raised px-1.5 text-fg ring-2 ring-focus outline-none"
      style={{ left: `calc(${x} - 6px)` }}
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
  const alone = useApp(oneComputer);
  // 只有一台电脑时不提机器置顶，已经选了的仍列出，才能取消。
  const offered = { global: true, device: !alone || scope === "device", project: project !== undefined };
  return (
    <Submenu icon={<PushPinIcon className="size-icon" />} label={t("task.pin")}>
      {(["global", "device", "project"] as const).map((item) => offered[item] && (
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
    <Submenu icon={<AlarmIcon className="size-icon" />} label={label}>
      {snoozeChoices(now).map(({ label: name, at }) => (
        <MenuItem key={name} onClick={() => void snoozeWithUndo(ids, at)}>
          {t(name)}<span className="ml-auto pl-4 text-meta text-fg-subtle tabular-nums">{whenText(at, now)}</span>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onClick={() => useShell.setState({ snoozing: ids })}>{t("snooze.custom")}</MenuItem>
    </Submenu>
  );
}

function ChatGroupMenu({ id }: { id: string }) {
  const t = useT();
  const state = useApp();
  return (
    <GroupMenu
      icon={<ListChecksIcon className="size-icon" />} label={t("group.chats")} groups={joinableGroups(state, id)} current={state.sessions[id]?.session?.group}
      none={t("group.none")} onPick={(group) => void setChatGroup(id, group)} onCreate={() => useShell.setState({ naming: { sessionId: id } })}
    />
  );
}

/** 换到别的分组、新建和移出。对话分组和项目分组共用。 */
export function GroupMenu({ icon, label, groups, current, none, onPick, onCreate }: {
  icon: ReactNode; label: string;
  /** 能换到的分组，不含当前的。 */
  groups: Group[]; current?: Group;
  /** 没有能换到的分组时的说明。 */
  none?: string;
  onPick(group: Group | null): void; onCreate(): void;
}) {
  const t = useT();
  return (
    <Submenu icon={icon} label={label}>
      {(current || groups.length > 0) && (
        <MenuRadioGroup
          value={current?.id ?? ""} onValueChange={(value: string) => {
            const { id, name } = groups.find((group) => group.id === value)!;
            onPick({ id, name });
          }}
        >
          {[...(current ? [current] : []), ...groups].map((group) => (
            <MenuRadioItem key={group.id} value={group.id} closeOnClick><span className="max-w-56 truncate">{group.name}</span></MenuRadioItem>
          ))}
        </MenuRadioGroup>
      )}
      {none && !groups.length && <p className="max-w-60 px-2 py-1.5 text-meta text-fg-subtle">{none}</p>}
      {(current || groups.length > 0 || none) && <MenuSeparator />}
      <MenuItem onClick={onCreate}><PlusIcon className="size-icon" />{t("group.create")}</MenuItem>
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
  const sent = useApp((state) => !!agentBehind(state, id));
  if (!supported) {
    return (
      <MenuItem onClick={() => void setPin([id], pinned ? null : "global")}>
        {pinned ? <PushPinSlashIcon className="size-icon" /> : <PushPinIcon className="size-icon" />}{t(pinned ? "task.unpin" : "task.pin")}
      </MenuItem>
    );
  }
  return (
    <>
      <PinMenu id={id} />
      {/* Domo 派出的置顶后才在侧栏里，提醒和分组没有地方显示。 */}
      {(!sent || pinned) && (
        <>
          {later
            ? <MenuItem onClick={() => void snooze([id], null)}><AlarmSlashIcon className="size-icon" />{t("snooze.cancel")}</MenuItem>
            : <SnoozeMenu ids={[id]} label={t("snooze.title")} />}
          <ChatGroupMenu id={id} />
        </>
      )}
    </>
  );
}

/** 一行任务和它的按钮：悬停出现归档和“⋯”，右键打开同一个菜单。只读任务和旧版后台服务没有。 */
export function TaskActions({ id, x, organize, className, top, children }: {
  id: string;
  /** 标题左缘，改名的输入框和它对齐。 */
  x: string;
  /** 顶层任务才能置顶、稍后提醒和分组。 */
  organize: boolean;
  className?: string;
  /** 按钮的中线，默认居中。 */
  top?: string;
  children: ReactNode;
}) {
  const t = useT();
  const session = useSlice(id, (slice) => slice.session);
  const agent = useApp((state) => isSuperAgent(state, id));
  const available = useApp((state) => sessionOnline(state, id) && sessionHost(state, id)?.features.sessionManagement) && session !== undefined && !session.readOnly;
  const menu = useContextMenu();
  const { open } = menu;
  const markable = useApp((state) => {
    if (!open || agent) return false;
    const need = selectNeed(state, id);
    return need !== "waiting" && (need === "error" || hasUnreadReply(state, id) || reminderOf(state, id) === "due");
  });
  const [renaming, setRenaming] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const title = session?.title || t("common.unnamedSession");
  const show = (next: boolean) => {
    if (next) previewHandle.close();
    menu.onOpenChange(next);
  };
  return (
    <div
      data-row data-actions={available || undefined} data-open={open || undefined} className={cn("group/row relative mb-px rounded-md data-open:bg-hover", className)}
      onContextMenu={(event) => {
        if (!available || renaming) return;
        previewHandle.close();
        menu.onContextMenu(event);
      }}
    >
      {children}
      {available && (
        <div className={rowActions} style={{ top }}>
          <button type="button" aria-label={t("task.archiveOne", { name: title })} title={t("task.archive")} onClick={() => void archiveSessions([id])} className={rowAction}><ArchiveIcon /></button>
          <Menu open={open} onOpenChange={show}>
            <MenuTrigger ref={button} aria-label={t("task.menu", { name: title })} className={rowAction}><DotsThreeIcon /></MenuTrigger>
            {/* 改名时焦点交给输入框，不回到按钮。 */}
            <MenuPopup anchor={menu.anchor} finalFocus={() => input.current ?? true}>
              <MenuItem onClick={() => setRenaming(true)}><PencilSimpleIcon className="size-icon" />{t("task.rename")}</MenuItem>
              {markable && <MenuItem onClick={() => void markSessionsRead([{ id }])}><CheckIcon className="size-icon" />{t("task.markRead")}</MenuItem>}
              {organize && !agent && !session.topicOf && <Organize id={id} />}
              <MenuSeparator />
              <MenuItem onClick={() => void archiveSessions([id])}><ArchiveIcon className="size-icon" />{t("task.archive")}</MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      )}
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
