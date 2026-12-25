// 改电脑或项目的名称和图标，侧栏和设置里的入口都打开这一个弹窗。
import type { DisplayIcon } from "@tenonade/protocol";
import { createElement, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { BUILTIN_ICONS, defaultComputer, ICON_COLORS, ProjectIcon } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { firstEmoji } from "@/lib/text";
import { errorText, updateDisplay } from "@/state/actions";
import { useShell } from "@/state/shell";
import { displayLocked, useApp, type HostState } from "@/state/store";

const EMOJI = ["📊", "📝", "📚", "💰", "🛒", "📷", "🎨", "🎮", "🎵", "🌐", "📱", "🤖", "🧪", "🔧", "🚀", "🏠", "🔒", "🌱", "💡", "⭐"];
const BUILTIN = ["laptop", "desktop", "mini-pc", "server", "code", "terminal", "globe", "book", "phone"] as const satisfies readonly (keyof typeof BUILTIN_ICONS)[];
const COLORS = Object.keys(ICON_COLORS) as (keyof typeof ICON_COLORS)[];

const inputClass = "h-button w-full min-w-0 rounded-md border border-line bg-sunken px-2 outline-none placeholder:text-fg-subtle focus:border-focus disabled:opacity-45";

function Choice({ label, on, onPick, children }: { label: string; on: boolean; onPick(): void; children: ReactNode }) {
  return (
    <button
      type="button" aria-label={label} title={label} aria-pressed={on} onClick={onPick}
      className="flex h-button items-center justify-center rounded-md text-title text-fg-muted outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-45 aria-pressed:bg-selected aria-pressed:text-fg"
    >
      {children}
    </button>
  );
}

export function DisplayDialog() {
  const target = useShell((state) => state.editing);
  const host = useApp((state) => state.hosts[target?.hostId ?? ""]);
  // 打开期间可能在别处移除。
  const exists = !!host && (!target?.projectId || host.projects.some((project) => project.id === target.projectId));
  const close = () => useShell.setState({ editing: undefined });
  return (
    <Dialog open={exists} onOpenChange={(open) => { if (!open) close(); }}>
      {exists && <Edit host={host} projectId={target?.projectId} onDone={close} />}
    </Dialog>
  );
}

function Edit({ host, projectId, onDone }: { host: HostState; projectId?: string; onDone(): void }) {
  const t = useT();
  const project = host.projects.find((item) => item.id === projectId);
  const item = project ?? host;
  // 只记改过的项，没改的随其他端的修改更新。
  const [edits, setEdits] = useState<{ name?: string; icon?: DisplayIcon | null }>({});
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const locked = displayLocked(host);
  const disabled = !!locked || busy;
  const icon = edits.icon === undefined ? item.icon : edits.icon;
  const builtin = icon?.type === "builtin" ? icon : undefined;
  const pick = (next: DisplayIcon | null, text = "") => {
    setEdits({ ...edits, icon: next });
    setTyped(text);
  };
  const save = async () => {
    const name = edits.name?.trim();
    const change = {
      ...(name !== undefined && name !== item.name && { name: name || null }),
      ...(edits.icon !== undefined && { icon: edits.icon }),
    };
    if (!Object.keys(change).length) return onDone();
    setBusy(true);
    setError(undefined);
    try {
      await updateDisplay(host.id, projectId, change);
      onDone();
    } catch (failure) {
      setEdits({});
      setTyped("");
      setError(t("display.failed", { reason: errorText(failure) }));
      setBusy(false);
    }
  };
  return (
    <DialogPopup title={t(project ? "display.titleProject" : "display.titleComputer")} description={t("display.desc")} className="w-[min(440px,calc(100vw-48px))]">
      <form className="text-ui" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {locked && <p role="status" className="mb-3 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{t(locked)}</p>}
        <fieldset disabled={disabled} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-meta text-fg-muted">{t("display.name")}</span>
            <input
              value={edits.name ?? item.name} maxLength={200} placeholder={t(project ? "display.nameHintProject" : "display.nameHintComputer")}
              onChange={(event) => setEdits({ ...edits, name: event.target.value })} className={inputClass}
            />
          </label>
          {project && (
            <div className="flex flex-col gap-1">
              <span className="text-meta text-fg-muted">{t("display.path")}</span>
              <span title={project.path} className="selectable truncate font-mono text-code">{project.path}</span>
            </div>
          )}
          <div role="group" aria-label={t("display.icon")} className="flex flex-col gap-1">
            <span className="text-meta text-fg-muted">{t("display.icon")}</span>
            <div className="grid grid-cols-10 gap-0.5">
              <Choice label={t("display.iconDefault")} on={!icon} onPick={() => pick(null)}>
                {project ? <ProjectIcon /> : createElement(defaultComputer(host.id), { className: "size-icon-toolbar" })}
              </Choice>
              {BUILTIN.map((name) => {
                const Icon = BUILTIN_ICONS[name];
                const on = builtin?.name === name;
                return (
                  <Choice key={name} label={t(`display.icon.${name}`)} on={on} onPick={() => pick({ ...builtin, type: "builtin", name })}>
                    <Icon className="size-icon-toolbar" />
                  </Choice>
                );
              })}
              {EMOJI.map((emoji) => (
                <Choice key={emoji} label={emoji} on={icon?.type === "emoji" && icon.emoji === emoji} onPick={() => pick({ type: "emoji", emoji })}>{emoji}</Choice>
              ))}
            </div>
            {builtin && (
              <div role="group" aria-label={t("display.color")} className="grid grid-cols-10 gap-0.5">
                <Choice label={t("display.colorDefault")} on={!builtin.color} onPick={() => pick({ type: "builtin", name: builtin.name })}>
                  <span className="size-icon rounded-full bg-current" />
                </Choice>
                {COLORS.map((color) => (
                  <Choice key={color} label={t(`display.color.${color}`)} on={builtin.color === color} onPick={() => pick({ ...builtin, color })}>
                    <span className={cn("size-icon rounded-full bg-current", ICON_COLORS[color])} />
                  </Choice>
                ))}
              </div>
            )}
            <input
              value={typed} aria-label={t("display.emoji")} placeholder={t("display.emoji")} className={inputClass}
              onChange={(event) => {
                const emoji = firstEmoji(event.target.value);
                if (emoji) pick({ type: "emoji", emoji }, event.target.value);
                else setTyped(event.target.value);
              }}
            />
          </div>
        </fieldset>
        {error && <p role="alert" className="mt-3 text-meta text-status-error">{error}</p>}
        <div className="mt-4 flex gap-2">
          <Button variant="ghost" disabled={disabled} onClick={() => { setEdits({ name: "", icon: null }); setTyped(""); }}>{t("display.reset")}</Button>
          <span className="flex-1" />
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button type="submit" variant="primary" disabled={disabled}>{t("display.save")}</Button>
        </div>
      </form>
    </DialogPopup>
  );
}
