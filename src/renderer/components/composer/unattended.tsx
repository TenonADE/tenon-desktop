// 自动批准：Agent 要批准时由 Tenon 自动同意。开关在“权限”菜单的末尾，首次开启前先说明。
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { ShieldChecksIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { setDraft, setUnattended } from "@/state/actions";
import { draftHost, draftUnattended, sessionHost, switchesInPlace, useApp } from "@/state/store";

const INTRO_KEY = "tenon:unattended-intro-seen";

export interface Unattended {
  on: boolean;
  /** 不能改的原因。 */
  locked?: string | undefined;
  onChange(on: boolean): void;
}

/**
 * 输入框当前对着的对话的自动批准。新对话记在草稿里，建好时一起带上。
 * 等着交接到新对话的不沿用，话题要建好后才能开，这两种没有。说明只在本机看过一次，记在客户端本地。
 */
export function useUnattended(id: string | null) {
  const t = useT();
  const on = useApp((state) => {
    if (!id) return state.draft.topic ? undefined : draftUnattended(state);
    const session = state.handoffs[id] && !switchesInPlace(state, id) ? undefined : state.sessions[id]?.session;
    return session && (session.unattended ?? false);
  });
  const restricted = useApp((state) => (id ? sessionHost(state, id) : draftHost(state))?.relayTier === "ordinary") && !on;
  const [asking, setAsking] = useState(false);
  const change = (next: boolean) => {
    if (id) void setUnattended(id, next);
    else setDraft({ unattended: next });
  };
  const value: Unattended | undefined = on === undefined ? undefined : {
    on,
    locked: restricted ? t("session.unattendedRelay") : undefined,
    onChange: (next) => {
      if (next && !localStorage.getItem(INTRO_KEY)) setAsking(true);
      else change(next);
    },
  };
  const confirm = () => {
    localStorage.setItem(INTRO_KEY, "1");
    setAsking(false);
    change(true);
  };
  const intro = (
    <Dialog open={asking && !!value && !restricted} onOpenChange={setAsking}>
      <DialogPopup title={t("session.introTitle")}>
        <ul className="list-disc space-y-1 pl-5 text-ui">
          <li>{t("session.introAll")}</li>
          <li>{t("session.introMode")}</li>
          <li>{t("session.introChildren")}</li>
          <li>{t("session.introAlways")}</li>
          <li>{t("session.elevation")}</li>
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="primary" onClick={confirm}>{t("session.introConfirm")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
  return { value, intro };
}

/** 菜单末尾的开关，和上面选哪一档互不影响。 */
export function UnattendedItem({ on, locked, onChange }: Unattended) {
  const t = useT();
  return (
    <BaseMenu.CheckboxItem
      checked={on} disabled={!!locked} closeOnClick onCheckedChange={onChange}
      className="flex min-h-11 cursor-default items-center gap-2.5 rounded-md px-2 py-1 outline-none data-[highlighted]:bg-hover"
    >
      <ShieldChecksIcon className="size-icon-toolbar shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1">
        <span className="block">{t("session.unattended")}</span>
        {/* 说明再长也不撑宽菜单。 */}
        <span className="block w-0 min-w-full text-meta text-fg-subtle">{locked ?? t("session.unattendedDesc")}</span>
      </span>
      <input type="checkbox" checked={on} readOnly disabled={!!locked} aria-hidden tabIndex={-1} className="switch pointer-events-none" />
    </BaseMenu.CheckboxItem>
  );
}
