// 自动放行：Agent 要批准时由 Tenon 自动同意。开关在“怎么放行”菜单的末尾，首次开启前先说明。
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { ShieldChecksIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { setUnattended } from "@/state/actions";
import { sessionHost, useApp } from "@/state/store";

const INTRO_KEY = "tenon:unattended-intro-seen";

export interface Unattended {
  on: boolean;
  /** 不能改的原因。 */
  locked?: string | undefined;
  onChange(on: boolean): void;
}

/** 已有对话的自动放行。等着交给别的 Agent 时会新开对话，不沿用，这时没有。说明只在本机看过一次，记在客户端本地。 */
export function useUnattended(id: string | null) {
  const t = useT();
  const session = useApp((state) => id && !state.handoffs[id] ? state.sessions[id]?.session : undefined);
  const restricted = useApp((state) => !!id && sessionHost(state, id)?.relayTier === "ordinary") && !session?.unattended;
  const [asking, setAsking] = useState(false);
  const value: Unattended | undefined = session && {
    on: session.unattended ?? false,
    locked: restricted ? t("session.unattendedRelay") : undefined,
    onChange: (on) => {
      if (on && !localStorage.getItem(INTRO_KEY)) setAsking(true);
      else void setUnattended(session.id, on);
    },
  };
  const confirm = () => {
    localStorage.setItem(INTRO_KEY, "1");
    setAsking(false);
    void setUnattended(id!, true);
  };
  const intro = (
    <Dialog open={asking && !!session && !restricted} onOpenChange={setAsking}>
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
      <ShieldChecksIcon className={cn("size-icon-toolbar shrink-0", on ? "text-status-success" : "text-fg-muted")} />
      <span className="min-w-0 flex-1">
        <span className="block">{t("session.unattended")}</span>
        {/* 说明再长也不撑宽菜单。 */}
        <span className="block w-0 min-w-full text-meta text-fg-subtle">{locked ?? t("session.unattendedDesc")}</span>
      </span>
      <input type="checkbox" checked={on} readOnly disabled={!!locked} aria-hidden tabIndex={-1} className="switch pointer-events-none" />
    </BaseMenu.CheckboxItem>
  );
}
