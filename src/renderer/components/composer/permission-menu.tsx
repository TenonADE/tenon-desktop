import { Menu as BaseMenu } from "@base-ui/react/menu";
import { CheckIcon, EyeIcon, PencilSimpleIcon, ShieldCheckIcon, ShieldIcon, ShieldWarningIcon, SkipForwardIcon, SlidersHorizontalIcon } from "@/components/ui/icons.gen";
import type { Runtime, SessionConfig } from "@tenonade/protocol";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Menu, MenuPopup, MenuRadioGroup, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { modeLabel, modeOf, modesOf, withMode, type Mode } from "@/lib/session-config";
import { changeConfig } from "@/state/actions";
import { useApp } from "@/state/store";
import { useTarget } from "./target";
import { ToolButton } from "./tool-button";
import { UnattendedItem, useUnattended, type Unattended } from "./unattended";

const icons = {
  "approval-required": ShieldIcon, "auto-accept-edits": PencilSimpleIcon, auto: ShieldCheckIcon, "full-access": ShieldWarningIcon, plan: EyeIcon,
} satisfies Record<Mode, unknown>;

const chosen = (config: SessionConfig): Mode | "" => config.planMode ? "plan" : config.permissionMode ?? "";

/** “完全访问”确认过一次就不再问，记在客户端本地。 */
const CONFIRMED_KEY = "tenon:full-access-confirmed";

/** 输入框当前对着的任务的放行方式，已有对话还能在这里开关自动放行。 */
export function PermissionMenu() {
  const t = useT();
  const { runtime, config } = useTarget();
  const id = useApp((state) => state.selectedId);
  const { value: unattended, intro } = useUnattended(id);
  return runtime && (
    <>
      <PermissionField runtime={runtime} config={config} cycle note={id ? t("mode.next") : undefined} unattended={unattended} onChange={changeConfig} />
      {intro}
    </>
  );
}

/** 选放行方式。常驻显示当前这一档，完全访问标红。开着自动放行时写在这一档后面，两样都看得到。 */
export function PermissionField({ runtime, config, unset, cycle, note, unattended, onChange }: {
  runtime: Runtime; config: SessionConfig;
  /** 没选时不跟随 Agent 的默认档，改按这里写明的规则。 */
  unset?: { label: string; hint: string };
  /** 能用 ⇧Tab 切换。 */
  cycle?: boolean;
  note?: string; unattended?: Unattended | undefined; onChange(change: SessionConfig): void;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const modes = modesOf(runtime);
  if (modes.length === 0 && !unattended) return null;
  const mode = unset ? chosen(config) || undefined : modeOf(config, runtime);
  const label = unset && !mode ? unset.label : modeLabel(mode);
  const full = unattended?.on ? `${label} · ${t("session.unattended")}` : label;
  const Icon = mode ? icons[mode] : SlidersHorizontalIcon;
  const fallback = runtime.capabilities.defaultPermissionMode;

  const pick = (value: Mode | "") => {
    if (value === "full-access" && mode !== value && !localStorage.getItem(CONFIRMED_KEY)) setConfirming(true);
    else onChange(withMode(value || undefined));
  };
  const confirm = () => {
    localStorage.setItem(CONFIRMED_KEY, "1");
    setConfirming(false);
    onChange(withMode("full-access"));
  };

  const item = (value: Mode | "", ItemIcon: typeof ShieldIcon, name: string, hint: string) => (
    <BaseMenu.RadioItem
      key={value} value={value} closeOnClick
      className={cn("flex h-11 cursor-default items-center gap-2.5 rounded-md px-2 outline-none data-[highlighted]:bg-hover", value === "full-access" && "text-status-error")}
    >
      <ItemIcon className="size-icon-toolbar shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        <span className="block truncate text-meta text-fg-subtle">{hint}</span>
      </span>
      <BaseMenu.RadioItemIndicator><CheckIcon className="size-icon text-link" /></BaseMenu.RadioItemIndicator>
    </BaseMenu.RadioItem>
  );

  return (
    <>
      <Menu>
        <Tooltip content={`${t("mode.title")} · ${full}`} shortcut={cycle ? "⇧Tab" : undefined}>
          <MenuTrigger render={<ToolButton aria-label={full} className={cn(mode === "full-access" && "text-status-error hover:text-status-error data-[popup-open]:text-status-error")} />}>
            <Icon />
            <span className="min-w-0 truncate @max-[480px]:hidden">{label}</span>
            {/* 窄窗口只剩图标，自动放行另有一个。 */}
            {unattended?.on && (
              <span className="shrink-0 text-status-waiting">
                <SkipForwardIcon className="@min-[480px]:hidden" /><span className="@max-[480px]:hidden">· {t("session.unattended")}</span>
              </span>
            )}
          </MenuTrigger>
        </Tooltip>
        <MenuPopup>
          <div className="flex min-w-68 justify-between px-2 pt-1.5 pb-1 text-meta text-fg-subtle">
            <span>{t("mode.title")}</span>{cycle && <span>{t("mode.shortcut")}</span>}
          </div>
          <MenuRadioGroup value={chosen(config)} onValueChange={pick}>
            {item("", SlidersHorizontalIcon, unset?.label ?? t(fallback ? "mode.default" : "mode.native"),
              unset?.hint ?? (fallback ? t("mode.defaultHint", { mode: modeLabel(fallback) }) : t("mode.nativeHint")))}
            {modes.map((value) => item(value, icons[value], modeLabel(value), t(`mode.${value}Hint`)))}
          </MenuRadioGroup>
          {note && <p className="px-2 pt-0.5 pb-1 text-meta text-fg-subtle">{note}</p>}
          {unattended && <div className="mt-1 border-t border-line-subtle pt-1"><UnattendedItem {...unattended} /></div>}
        </MenuPopup>
      </Menu>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogPopup title={t("mode.confirmTitle")}>
          <ul className="list-disc space-y-1 pl-5 text-ui">
            <li>{t("mode.confirmRuns")}</li>
            <li>{t("mode.confirmRisk")}</li>
            <li>{t("mode.confirmUnattended")}</li>
          </ul>
          <p className="mt-3 text-meta text-fg-muted">{t("mode.confirmOnce")}</p>
          <div className="mt-4 flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" onClick={confirm}>{t("mode.confirm")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
