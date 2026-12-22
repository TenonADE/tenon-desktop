// 外观：深浅、强调色和主题文件。偏好和导入的主题保存在主进程，选择后立即生效。
import { Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { type Appearance } from "../../../shared/theme";
import { Button } from "@/components/ui/button";
import { toastError, toastManager } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { errorText } from "@/state/actions";
import { changeTheme, importTheme, removeTheme, useTheme } from "@/theme";

const MODES = ["system", "light", "dark"] as const satisfies readonly Appearance[];

const ACCENTS = [
  ["#2c63c9", "theme.accentBlue"],
  ["#6a55c4", "theme.accentPurple"],
  ["#1f7a58", "theme.accentGreen"],
  ["#9a6209", "theme.accentAmber"],
  ["#b83a6c", "theme.accentRose"],
] as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3 text-xs">
      <span className="min-w-0 flex-1 text-fg-muted">{label}</span>
      {children}
    </div>
  );
}

function Swatch({ label, checked, color, onSelect }: { label: string; checked: boolean; color?: string; onSelect: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={checked} aria-label={label} title={label} onClick={onSelect}
      className={cn("size-5 rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus", checked && "ring-2 ring-fg-muted ring-offset-2 ring-offset-raised")}
      style={{ background: color ?? "linear-gradient(135deg, var(--tn-text-tertiary) 50%, var(--tn-surface-selected) 50%)" }}
    />
  );
}

export function AppearanceSettings() {
  const t = useT();
  const { appearance, accent, themeId, themes, theme } = useTheme();
  const fixed = theme && !(theme.light && theme.dark) ? (theme.light ? "light" : "dark") : undefined;
  const run = (action: Promise<unknown>) => void action.catch((error) => toastError(t("theme.failed"), errorText(error)));

  async function pickFile() {
    const result = await importTheme();
    if (!result) return;
    if (!result.ok) return toastError(t("theme.importFailed"), result.error);
    toastManager.add({
      title: t("theme.imported", { name: result.state.theme!.name }),
      description: result.ignored.length ? t("theme.ignored", { tokens: result.ignored.join(", ") }) : undefined,
    });
  }

  return (
    <div>
      <Row label={fixed ? t("theme.modeFixed") : t("theme.mode")}>
        <div role="radiogroup" aria-label={t("theme.mode")} className="flex rounded-md bg-sunken p-0.5">
          {MODES.map((mode) => {
            const checked = (fixed ?? appearance) === mode;
            return (
              <button
                key={mode} type="button" role="radio" aria-checked={checked} disabled={!!fixed}
                onClick={() => run(changeTheme({ appearance: mode }))}
                className={cn("h-6 rounded-sm px-2.5 text-fg-muted disabled:opacity-60", checked && "bg-selected text-fg")}
              >
                {t(`theme.${mode}`)}
              </button>
            );
          })}
        </div>
      </Row>
      <Row label={t("theme.accent")}>
        <div role="radiogroup" aria-label={t("theme.accent")} className="flex items-center gap-2">
          <Swatch label={t("theme.accentDefault")} checked={!accent} onSelect={() => run(changeTheme({ accent: null }))} />
          {ACCENTS.map(([color, label]) => (
            <Swatch key={color} label={t(label)} color={color} checked={accent === color} onSelect={() => run(changeTheme({ accent: color }))} />
          ))}
        </div>
        <input
          type="color" aria-label={t("theme.accentCustom")} title={t("theme.accentCustom")} value={accent ?? ACCENTS[0][0]}
          onChange={(event) => run(changeTheme({ accent: event.target.value }))}
          className="h-6 w-8 rounded-sm border border-line bg-transparent"
        />
      </Row>
      <Row label={t("theme.theme")}>
        <select
          aria-label={t("theme.theme")} value={themeId ?? ""}
          onChange={(event) => run(changeTheme({ themeId: event.target.value || null }))}
          className="h-7 max-w-52 rounded-md border border-line bg-raised px-1.5"
        >
          <option value="">{t("theme.builtin")}</option>
          {themes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        {themeId && (
          <Button variant="ghost" size="icon-sm" aria-label={t("theme.remove")} title={t("theme.remove")} onClick={() => run(removeTheme(themeId))}>
            <Trash2 />
          </Button>
        )}
        <Button size="sm" onClick={() => run(window.tenon!.exportTheme())}>{t("theme.export")}</Button>
        <Button size="sm" onClick={() => run(pickFile())}>{t("theme.import")}</Button>
      </Row>
      <p className="text-xs text-fg-subtle">{t("theme.hint")}</p>
    </div>
  );
}
