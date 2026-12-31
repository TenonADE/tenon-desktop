import type { CSSProperties } from "react";
import { themeSample, TOOL_ICON_STYLES, type Appearance, type BuiltinTheme, type StepStyle, type TextSize, type Tone, type ToolIcons } from "../../../shared/theme";
import { builtinThemes } from "../../../shared/theme-tokens.gen";
import { ActionIcon, ToolIcon } from "@/components/thread/steps";
import { CopyButton, DiffCount } from "@/components/thread/sections";
import { PaletteIcon, PlusIcon } from "@/components/ui/icons.gen";
import { Segmented } from "@/components/ui/segmented";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { RECENT_RANGES } from "@/lib/sidebar-groups";
import { elapsedText } from "@/lib/steps";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import { changeTheme, useTheme } from "@/theme";
import { SettingsGroup, SettingsRow } from "./group";

const MODES = ["system", "light", "dark"] as const satisfies readonly Appearance[];
const TONES = ["soft", "strong"] as const satisfies readonly Tone[];
const SIZES = ["small", "standard", "large"] as const satisfies readonly TextSize[];
const STEP_STYLES = ["icons", "text"] as const satisfies readonly StepStyle[];
const ACCENTS = [
  [builtinThemes.sky.soft.light["accent.default"], "theme.accentBlue"],
  [builtinThemes.lilac.soft.light["accent.default"], "theme.accentPurple"],
  [builtinThemes.mint.soft.light["accent.default"], "theme.accentGreen"],
  [builtinThemes.amber.soft.light["accent.default"], "theme.accentAmber"],
  [builtinThemes.rose.soft.light["accent.default"], "theme.accentRose"],
] as const;
const spectrum = `conic-gradient(${[...ACCENTS, ACCENTS[0]].map(([color]) => color).join(",")})`;
const swatchClass = "grid size-6.5 shrink-0 place-items-center rounded-full text-accent-fg outline-offset-2 outline-focus focus-within:outline-2 focus-visible:outline-2";
const run = (action: Promise<unknown>, t: ReturnType<typeof useT>) => void action.catch((error) => toastError(t("theme.failed"), errorText(error)));

/** 设置和引导共用同一段对话，随选择变化。 */
export function AppearancePreview() {
  const t = useT();
  const stepStyle = useTheme((state) => state.stepStyle);
  return (
    <div className="wall rounded-md text-body">
      <div className="wall-joint tn-conversation flex flex-col rounded-[inherit] p-4">
        <div className="tn-mine-width self-end rounded-lg rounded-br-sm bg-mine bg-linear-to-b from-mine-top to-mine px-3.5 py-2 text-fg shadow-mine">{t("theme.previewAsk")}</div>
        <div className="tn-message-meta tn-mine-meta mt-1 ml-auto">
          <time>14:21</time>
          <CopyButton text={t("theme.previewAsk")} className="rounded-full" />
        </div>
        <div className="tn-reply mt-2 rounded-lg rounded-bl-sm bg-card px-4 py-2 text-fg-body shadow-card">
          <div className="flex h-row min-w-0 items-center gap-2 text-steps text-fg-muted">
            {stepStyle === "text" ? (
              <>
                <span className="inline-flex shrink-0 items-center gap-1">
                  <ActionIcon action="edit" />
                  <ActionIcon action="execute" />
                </span>
                <span className="min-w-0 truncate">
                  {t("steps.files.edit", { files: t("theme.previewFile") })}{" "}
                  <DiffCount additions={12} deletions={3} />
                  <span aria-hidden className="mx-1.5 text-fg-subtle/50">·</span>
                  {t("steps.commands", { count: 2 })}
                </span>
              </>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1.5 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <ActionIcon action="edit" />
                  <span><span className="text-fg-subtle">×</span>2</span>
                  <DiffCount additions={12} deletions={3} />
                </span>
                <span aria-hidden className="text-fg-subtle/50">·</span>
                <span className="inline-flex items-center gap-1">
                  <ActionIcon action="execute" />
                  <span><span className="text-fg-subtle">×</span>2</span>
                </span>
              </span>
            )}
          </div>
          <p className="mt-1">{t("theme.previewReply")}</p>
        </div>
        <div className="tn-message-meta mt-1">
          <CopyButton text={t("theme.previewReply")} label={t("steps.copyReply")} className="tn-reply-actions rounded-full" />
          <span><time>14:21</time> · {t("turnStats.elapsed", { time: elapsedText(8000) })}</span>
        </div>
      </div>
    </div>
  );
}

export function ReplyCardsToggle() {
  const t = useT();
  const checked = useTheme((state) => state.replyCards);
  return (
    <Toggle label={t("theme.replyCards")} description={t("theme.replyCardsHint")} checked={checked}
      onChange={(replyCards) => run(changeTheme({ replyCards }), t)} />
  );
}

export function ModeChoice({ wide }: { wide?: boolean }) {
  const t = useT();
  const appearance = useTheme((state) => state.appearance);
  return (
    <Segmented
      label={t("theme.mode")} options={MODES.map((mode) => ({ value: mode, label: t(`theme.${mode}`) }))} value={appearance} wide={wide}
      onChange={(mode) => run(changeTheme({ appearance: mode }), t)}
    />
  );
}

export function BuiltinThemes() {
  const t = useT();
  const theme = useTheme();
  return (Object.keys(builtinThemes) as BuiltinTheme[]).map((id) => {
    const selected = theme.themeId === id;
    return (
      <button
        key={id} type="button" role="radio" aria-checked={selected} onClick={() => run(changeTheme({ themeId: id }), t)}
        className={cn("group grid min-w-0 justify-items-center gap-2 text-meta outline-none", selected ? "font-semibold text-fg" : "text-fg-muted hover:text-fg")}
      >
        <span style={themeSample(theme, id) as CSSProperties}
          className={cn("wall relative h-23 w-full rounded-md inset-ring inset-ring-line-subtle outline-offset-2 outline-focus group-focus-visible:outline-2", selected && "outline-2")}>
          <i className="absolute top-3 right-2 h-3.75 w-[54%] rounded-full bg-mine inset-ring inset-ring-[var(--tn-border-mine)]" />
          <i className="absolute top-8.5 left-2 h-3.75 w-[62%] rounded-full bg-card ring-1 ring-[var(--tn-border-card)]" />
          <i className="absolute right-2 bottom-2.25 size-4.5 rounded-full bg-vivid" />
        </span>
        <span className="max-w-full truncate">{t(`theme.${id}`)}</span>
      </button>
    );
  });
}

function Accents() {
  const t = useT();
  const theme = useTheme();
  const { accent } = theme;
  const custom = accent !== null && !ACCENTS.some(([color]) => color === accent);
  return (
    <div role="radiogroup" aria-label={t("theme.accent")} className="flex shrink-0 items-center gap-3">
      <button
        type="button" role="radio" aria-checked={!accent} aria-label={t("theme.accentDefault")} title={t("theme.accentDefault")}
        onClick={() => run(changeTheme({ accent: null }), t)} style={themeSample(theme, theme.themeId) as CSSProperties}
        className={cn(swatchClass, "bg-accent", !accent && "outline-2")}
      >
        <PaletteIcon aria-hidden className="size-4" />
      </button>
      {ACCENTS.map(([color, label]) => (
        <button
          key={color} type="button" role="radio" aria-checked={accent === color} aria-label={t(label)} title={t(label)}
          onClick={() => run(changeTheme({ accent: color }), t)} style={{ background: color }} className={cn(swatchClass, accent === color && "outline-2")}
        />
      ))}
      <label title={t("theme.accentCustom")} className={cn(swatchClass, "relative overflow-hidden", custom && "outline-2")} style={{ background: custom ? accent : spectrum }}>
        <PlusIcon aria-hidden className="size-4" />
        <input
          type="color" aria-label={t("theme.accentCustom")} value={accent ?? ACCENTS[0][0]} className="absolute inset-0 size-full opacity-0"
          onChange={(event) => run(changeTheme({ accent: event.target.value }), t)}
        />
      </label>
    </div>
  );
}

function ToolIconSwatches({ value, onChange }: { value: ToolIcons; onChange: (value: ToolIcons) => void }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t("theme.toolIcons")} className="flex shrink-0 items-center gap-2.5">
      {TOOL_ICON_STYLES.map((preset) => {
        const selected = value === preset;
        const label = t(`theme.toolIcons.${preset}`);
        return (
          <button
            key={preset}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange(preset)}
            className={cn(
              "grid size-7.5 shrink-0 place-items-center rounded-full border border-line-subtle bg-raised outline-offset-2 outline-focus transition-colors hover:border-line-strong focus-visible:outline-2",
              selected && "border-transparent outline-2",
            )}
          >
            <ToolIcon kind="execute" preset={preset} compact={preset !== "color-halo"} />
          </button>
        );
      })}
    </div>
  );
}

export function AppearanceSettings() {
  const t = useT();
  const { tone, size, stepStyle, toolIcons, replyCards, relief } = useTheme();
  const range = useShell((state) => state.recentRange);
  return (
    <div>
      <SettingsGroup title={t("theme.preview")} bodyClassName="p-4"><AppearancePreview /></SettingsGroup>
      <SettingsGroup title={t("theme.display")}>
        <SettingsRow label={t("theme.mode")}><ModeChoice /></SettingsRow>
        <SettingsRow label={t("theme.tone")}>
          <Segmented
            label={t("theme.tone")} options={TONES.map((value) => ({ value, label: t(`theme.${value}`) }))} value={tone}
            onChange={(value) => run(changeTheme({ tone: value }), t)}
          />
        </SettingsRow>
        <SettingsRow label={t("theme.size")}>
          <Segmented
            label={t("theme.size")} options={SIZES.map((value) => ({ value, label: t(`theme.size.${value}`) }))} value={size}
            onChange={(value) => run(changeTheme({ size: value }), t)}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("theme.theme")} bodyClassName="p-4">
        <div role="radiogroup" aria-label={t("theme.theme")} className="grid grid-cols-3 gap-3 @min-[640px]:grid-cols-6">
          <BuiltinThemes />
        </div>
      </SettingsGroup>
      <SettingsGroup title={t("theme.chat")}>
        <SettingsRow label={t("theme.stepStyle")}>
          <Segmented
            label={t("theme.stepStyle")} options={STEP_STYLES.map((value) => ({ value, label: t(`theme.stepStyle.${value}`) }))} value={stepStyle}
            onChange={(value) => run(changeTheme({ stepStyle: value }), t)}
          />
        </SettingsRow>
        <SettingsRow label={t("theme.toolIcons")}>
          <ToolIconSwatches value={toolIcons} onChange={(value) => run(changeTheme({ toolIcons: value }), t)} />
        </SettingsRow>
        <ReplyCardsToggle />
        <Toggle
          label={t("theme.relief")} description={replyCards ? "" : t("theme.reliefHint")} checked={relief}
          onChange={(value) => run(changeTheme({ relief: value }), t)}
        />
      </SettingsGroup>
      <SettingsGroup title={t("theme.accent")}>
        <SettingsRow label={t("theme.accentHint")}><Accents /></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("activity.short")}>
        <SettingsRow label={t("activity.range")} hint={t("activity.rangeHint")}>
          <Segmented
            label={t("activity.range")} options={RECENT_RANGES.map((value) => ({ value, label: t(`activity.range.${value}`) }))} value={range}
            onChange={(recentRange) => useShell.setState({ recentRange })}
          />
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}
