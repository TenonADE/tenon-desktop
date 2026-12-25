// 外观：深浅、强调色、主题文件和活动视图的最近范围。偏好和导入的主题保存在主进程，最近范围存在 tenon:shell，选择后立即生效。
import { TrashIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { Appearance, BuiltinTheme, TextSize } from "../../../shared/theme";
import { builtinThemes } from "../../../shared/theme-tokens.gen";
import { Button } from "@/components/ui/button";
import { toastError, toastManager } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { RECENT_RANGES } from "@/lib/sidebar-groups";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import { changeTheme, importTheme, removeTheme, useTheme } from "@/theme";

const MODES = ["system", "light", "dark"] as const satisfies readonly Appearance[];

const SIZES = ["small", "standard", "large"] as const satisfies readonly TextSize[];

const ACCENTS = [
  ["#116ab6", "theme.accentBlue"],
  ["#6a55c4", "theme.accentPurple"],
  ["#137a56", "theme.accentGreen"],
  ["#8d5c0c", "theme.accentAmber"],
  ["#b23767", "theme.accentRose"],
] as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3 text-meta">
      <span className="min-w-0 flex-1 text-fg-muted">{label}</span>
      {children}
    </div>
  );
}

function Swatch({ label, checked, color, onSelect }: { label: string; checked: boolean; color?: string; onSelect: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={checked} aria-label={label} title={label} onClick={onSelect}
      className={cn("size-icon-nav rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus", checked && "ring-2 ring-fg-muted ring-offset-2 ring-offset-raised")}
      style={{ background: color ?? "linear-gradient(135deg, var(--tn-text-tertiary) 50%, var(--tn-surface-selected) 50%)" }}
    />
  );
}

function Choice<T extends string>({ label, options, value, disabled, onChange }: {
  label: string; options: { value: T; label: string }[]; value: T; disabled?: boolean; onChange(value: T): void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-sunken p-0.5">
      {options.map((option) => (
        <button
          key={option.value} type="button" role="radio" aria-checked={value === option.value} disabled={disabled} onClick={() => onChange(option.value)}
          className={cn("h-button-sm rounded-sm px-2.5 text-fg-muted disabled:opacity-60", value === option.value && "bg-selected text-fg")}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function AppearanceSettings() {
  const t = useT();
  const { appearance, size, accent, themeId, themes, theme } = useTheme();
  const range = useShell((state) => state.recentRange);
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
        <Choice
          label={t("theme.mode")} options={MODES.map((mode) => ({ value: mode, label: t(`theme.${mode}`) }))} value={fixed ?? appearance} disabled={!!fixed}
          onChange={(mode) => run(changeTheme({ appearance: mode }))}
        />
      </Row>
      <Row label={t("theme.size")}>
        <Choice
          label={t("theme.size")} options={SIZES.map((value) => ({ value, label: t(`theme.size.${value}`) }))} value={size}
          onChange={(value) => run(changeTheme({ size: value }))}
        />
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
          className="h-button-sm w-8 rounded-sm border border-line bg-transparent"
        />
      </Row>
      <Row label={t("theme.theme")}>
        <select
          aria-label={t("theme.theme")} value={themeId}
          onChange={(event) => run(changeTheme({ themeId: event.target.value }))}
          className="h-row max-w-52 rounded-md border border-line bg-raised px-1.5"
        >
          {(Object.keys(builtinThemes) as BuiltinTheme[]).map((id) => <option key={id} value={id}>{t(`theme.${id}`)}</option>)}
          {themes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        {theme && (
          <Button variant="ghost" size="icon-sm" aria-label={t("theme.remove")} title={t("theme.remove")} onClick={() => run(removeTheme(themeId))}>
            <TrashIcon />
          </Button>
        )}
        <Button size="sm" onClick={() => run(window.tenon!.exportTheme())}>{t("theme.export")}</Button>
        <Button size="sm" onClick={() => run(pickFile())}>{t("theme.import")}</Button>
      </Row>
      <p className="text-meta text-fg-subtle">{t("theme.hint")}</p>
      <div className="mt-4 border-t border-line pt-3">
        <Row label={t("activity.range")}>
          <Choice
            label={t("activity.range")} options={RECENT_RANGES.map((value) => ({ value, label: t(`activity.range.${value}`) }))} value={range}
            onChange={(recentRange) => useShell.setState({ recentRange })}
          />
        </Row>
        <p className="text-meta text-fg-subtle">{t("activity.rangeHint")}</p>
      </div>
    </div>
  );
}
