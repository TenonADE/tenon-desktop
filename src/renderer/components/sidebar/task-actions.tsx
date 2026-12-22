import { Archive, Ellipsis, Pencil, Pin, PinOff } from "lucide-react";
import { useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { archiveSession, renameSession, setPinned } from "@/state/actions";
import { sessionHost, sessionOnline, useApp, useSlice } from "@/state/store";
import { previewHandle } from "./task-preview";

/** 行里和“⋯”占同一位置的内容，按钮出现时让出来。 */
export const yieldToMenu =
  "group-data-menu/task:group-hover/task:invisible group-data-menu/task:group-has-focus-visible/task:invisible group-data-open/task:invisible";

/** 就地改名：回车或失焦保存，Esc 取消，空白或没改不保存。 */
function RenameInput({ ref, title, className, style, onDone }: {
  ref: Ref<HTMLInputElement>; title: string; className: string; style?: CSSProperties; onDone(name: string | undefined, byKey: boolean): void;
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
      className={cn("absolute z-10 min-w-0 rounded-sm bg-raised px-1.5 text-fg ring-2 ring-focus outline-none", className)}
      style={style}
    />
  );
}

/** 任务行的菜单：悬停出现“⋯”，右键打开同一个。只读任务和旧版后台服务不显示。 */
export function TaskActions({ id, pinnable, className, buttonClass, inputClass, inputStyle, children }: {
  id: string;
  /** 只有顶层任务能置顶。 */
  pinnable: boolean;
  className?: string;
  buttonClass: string;
  inputClass: string;
  inputStyle?: CSSProperties;
  children: ReactNode;
}) {
  const t = useT();
  const session = useSlice(id, (slice) => slice.session);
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
      className={cn("group/task relative", className)} data-menu={available || undefined} data-open={open || undefined}
      onContextMenu={(event) => {
        if (!available || renaming) return;
        event.preventDefault();
        show(true);
      }}
    >
      {children}
      {available && (
        <Menu open={open} onOpenChange={show}>
          <MenuTrigger
            ref={button} aria-label={t("task.menu", { name: title })}
            className={cn(
              "absolute flex size-5 items-center justify-center rounded-sm text-fg-muted opacity-0 outline-none hover:bg-selected hover:text-fg group-hover/task:opacity-100 group-has-focus-visible/task:opacity-100 group-data-open/task:opacity-100 focus-visible:ring-2 focus-visible:ring-focus",
              buttonClass,
            )}
          >
            <Ellipsis className="size-4" />
          </MenuTrigger>
          {/* 改名时焦点交给输入框，不回到按钮。 */}
          <MenuPopup finalFocus={() => input.current ?? true}>
            <MenuItem onClick={() => setRenaming(true)}><Pencil className="size-3.5" />{t("task.rename")}</MenuItem>
            {pinnable && (
              <MenuItem onClick={() => void setPinned(id, !session.pinned)}>
                {session.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                {t(session.pinned ? "task.unpin" : "task.pin")}
              </MenuItem>
            )}
            <MenuItem onClick={() => void archiveSession(id)}><Archive className="size-3.5" />{t("task.archive")}</MenuItem>
          </MenuPopup>
        </Menu>
      )}
      {renaming && (
        <RenameInput
          ref={input} title={session?.title ?? ""} className={inputClass} style={inputStyle}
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
