// 分组起名和自选提醒时间的弹窗。
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { inputTime } from "@/lib/snooze";
import { setChatGroup, setProjectGroup, snooze, updateGroup } from "@/state/actions";
import { useShell } from "@/state/shell";
import { useApp } from "@/state/store";

const inputClass = "h-8 w-full rounded-md border border-line bg-sunken px-2 outline-none focus:border-focus";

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

export function SidebarDialogs() {
  const t = useT();
  const naming = useShell((state) => state.naming);
  const snoozing = useShell((state) => state.snoozing);
  const now = useApp((state) => state.now);
  if (naming) {
    const { list, hostId, id, name, sessionId, projectIds } = naming;
    return (
      <Ask
        title={t(id ? "group.rename" : "group.createTitle")} onClose={() => useShell.setState({ naming: undefined })}
        onSubmit={(value) => {
          if (id) return void (value !== name && updateGroup(list, hostId, id, value));
          const group = { id: crypto.randomUUID(), name: value };
          if (sessionId) void setChatGroup(sessionId, group);
          else void setProjectGroup(hostId, projectIds!, group);
        }}
      >
        <input name="value" autoFocus aria-label={t("group.name")} placeholder={t("group.name")} defaultValue={name} onFocus={(event) => event.target.select()} className={inputClass} />
      </Ask>
    );
  }
  if (snoozing) {
    return (
      <Ask
        title={t("snooze.customTitle")} onClose={() => useShell.setState({ snoozing: undefined })}
        onSubmit={(value) => void snooze(snoozing, new Date(value).getTime())}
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
