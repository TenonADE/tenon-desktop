// 外观：预览、深浅、字号、主题、强调色、背景、主题文件和状态视图的最近范围。偏好、导入的主题和背景图片保存在主进程，最近范围存在 tenon:shell，选择后立即生效。
import { PaletteIcon, PlusIcon, TrashIcon } from "@/components/ui/icons.gen";
import { useRef, useState, type CSSProperties } from "react";
import type { Appearance, Background, BuiltinTheme, TextSize, ThemeState, Tone, ToolIcons } from "../../../shared/theme";
import { effectiveTone, themeSample } from "../../../shared/theme";
import { builtinThemes } from "../../../shared/theme-tokens.gen";
import { ToolIcon } from "@/components/thread/steps";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { CopyButton, DiffCount } from "@/components/thread/sections";
import { Segmented } from "@/components/ui/segmented";
import { toastError, toastManager } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { RECENT_RANGES } from "@/lib/sidebar-groups";
import { elapsedText } from "@/lib/steps";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import { changeTheme, importTheme, removeTheme, setWallImage, useTheme } from "@/theme";
import { SettingsGroup, SettingsRow } from "./group";

const MODES = ["system", "light", "dark"] as const satisfies readonly Appearance[];
const TONES = ["soft", "strong"] as const satisfies readonly Tone[];
const SIZES = ["small", "standard", "large"] as const satisfies readonly TextSize[];
const TOOL_ICONS = ["color", "gray"] as const satisfies readonly ToolIcons[];
const BACKGROUNDS = ["theme", "plain", "image"] as const satisfies readonly Background[];

const ACCENTS = [
  ["#116ab6", "theme.accentBlue"],
  ["#6a55c4", "theme.accentPurple"],
  ["#137a56", "theme.accentGreen"],
  ["#8d5c0c", "theme.accentAmber"],
  ["#b23767", "theme.accentRose"],
] as const;

const swatchClass = "grid size-6.5 shrink-0 place-items-center rounded-full text-white outline-offset-2 outline-focus focus-within:outline-2 focus-visible:outline-2";

/** 一问一答的示例，随下面的选择变化。 */
function Preview() {
  const t = useT();
  return (
    <SettingsGroup title={t("theme.preview")} bodyClassName="p-4">
      <div className="wall rounded-md text-body">
        <div className="wall-joint flex flex-col p-4">
          <div className="tn-mine-width self-end rounded-lg rounded-br-sm bg-mine bg-linear-to-b from-mine-top to-mine px-3.5 py-2 text-fg shadow-mine">{t("theme.previewAsk")}</div>
          <div className="tn-message-meta tn-mine-meta mt-1 ml-auto">
            <time>14:21</time>
            <CopyButton text={t("theme.previewAsk")} className="rounded-full" />
          </div>
          <div className="mt-2 rounded-lg rounded-bl-sm bg-raised px-4 py-2 text-fg-body shadow-card">
            <p className="flex h-row min-w-0 items-center gap-2 text-ui">
              <ToolIcon kind="edit" />
              <span className="shrink-0 font-semibold text-fg">{t("steps.did.edit")}</span>
              <span className="min-w-0 truncate text-fg-muted">{t("theme.previewFile")}</span>
              <span className="font-mono text-code"><DiffCount additions={2} deletions={1} /></span>
            </p>
            <p className="mt-1">{t("theme.previewReply")}</p>
          </div>
          <div className="tn-message-meta mt-1">
            <CopyButton text={t("theme.previewReply")} label={t("steps.copyReply")} className="rounded-full" />
            <span><time>14:21</time> · {t("turnStats.elapsed", { time: elapsedText(8000) })}</span>
          </div>
        </div>
      </div>
    </SettingsGroup>
  );
}

function ThemeTile({ id, name, selected }: { id: string; name: string; selected: boolean }) {
  const t = useT();
  const theme = useTheme();
  const removable = !Object.hasOwn(builtinThemes, id);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="group relative">
      <button
        type="button" role="radio" aria-checked={selected} aria-label={name} onClick={() => run(changeTheme({ themeId: id }), t)}
        className={cn("grid w-full justify-items-center gap-2 text-meta outline-none", selected ? "font-semibold text-fg" : "text-fg-muted hover:text-fg")}
      >
        <span
          style={{ ...themeSample(theme, id), "--wall-image": "initial" } as CSSProperties}
          className={cn("wall relative h-23 w-full rounded-md inset-ring inset-ring-line-subtle outline-offset-2 outline-focus group-has-focus-visible:outline-2", selected && "outline-2")}
        >
          <i className="absolute top-3 right-2 h-3.75 w-[54%] rounded-full bg-mine" />
          <i className="absolute top-8.5 left-2 h-3.75 w-[62%] rounded-full bg-raised" />
          <i className="absolute right-2 bottom-2.25 size-4.5 rounded-full bg-vivid" />
        </span>
        <span className="max-w-full truncate">{name}</span>
      </button>
      {removable && (
        <>
          <Button
            size="icon-sm" aria-label={t("theme.removeOf", { name })} title={t("theme.remove")} onClick={() => setConfirming(true)}
            className="absolute top-1 left-1 bg-raised opacity-0 shadow-1 group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <TrashIcon />
          </Button>
          <Dialog open={confirming} onOpenChange={setConfirming}>
            <DialogPopup title={t("theme.removeTitle", { name })} description={t("theme.removeDesc")}>
              {selected && <p className="mb-3">{t("theme.removeSelected", { name: t("theme.sky") })}</p>}
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
                <Button variant="danger" onClick={() => { setConfirming(false); run(removeTheme(id), t); }}>{t("common.remove")}</Button>
              </div>
            </DialogPopup>
          </Dialog>
        </>
      )}
    </div>
  );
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
      <label
        title={t("theme.accentCustom")} className={cn(swatchClass, "relative overflow-hidden", custom && "outline-2")}
        style={{ background: custom ? accent : "conic-gradient(#e5534b, #f0a02b, #4bb36b, #2a8df0, #8774e1, #e5534b)" }}
      >
        <PlusIcon aria-hidden className="size-4" />
        <input
          type="color" aria-label={t("theme.accentCustom")} value={accent ?? ACCENTS[0][0]} className="absolute inset-0 size-full opacity-0"
          onChange={(event) => run(changeTheme({ accent: event.target.value }), t)}
        />
      </label>
    </div>
  );
}

function Wall() {
  const t = useT();
  const files = useRef<HTMLInputElement>(null);
  const { background, relief, veil, hasImage } = useTheme();
  // 存着图片时，第一次点切回那张，已经在用时再点才是换图。
  const label = (value: Background) => t(value !== "image" || !hasImage ? `theme.wall.${value}` : background === "image" ? "theme.wall.change" : "theme.wall.saved");
  return (
    <>
      <SettingsRow label={t("theme.wall")}>
        <Segmented
          label={t("theme.wall")} options={BACKGROUNDS.map((value) => ({ value, label: label(value) }))} value={background}
          onChange={(value) => value === "image" && (!hasImage || background === "image") ? files.current!.click() : run(changeTheme({ background: value }), t)}
        />
        <input
          ref={files} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label={t("theme.wall.file")}
          onChange={({ target }) => {
            const file = target.files?.[0];
            target.value = "";
            if (file) setWallImage(file).catch(() => toastError(t("theme.failed"), t("theme.wall.unreadable")));
          }}
        />
      </SettingsRow>
      {background === "theme" && (
        <Toggle label={t("theme.relief")} checked={relief} onChange={(value) => run(changeTheme({ relief: value }), t)} />
      )}
      {background === "image" && (
        <SettingsRow label={t("theme.veil")} hint={t("theme.veilHint")}>
          <input
            type="range" min={0} max={80} defaultValue={veil} aria-label={t("theme.veil")} className="w-45 accent-link"
            onChange={(event) => run(changeTheme({ veil: Number(event.target.value) }), t)}
          />
        </SettingsRow>
      )}
    </>
  );
}

const run = (action: Promise<unknown>, t: ReturnType<typeof useT>) => void action.catch((error) => toastError(t("theme.failed"), errorText(error)));

/** 导入的主题只有一种深浅时，固定用它。 */
export const fixedMode = ({ theme }: ThemeState) => theme && !(theme.light && theme.dark) ? (theme.light ? "light" : "dark") : undefined;

/** 跟随系统、浅色或深色。 */
export function ModeChoice({ wide }: { wide?: boolean }) {
  const t = useT();
  const appearance = useTheme((state) => state.appearance);
  const fixed = useTheme(fixedMode);
  return (
    <Segmented
      label={t("theme.mode")} options={MODES.map((mode) => ({ value: mode, label: t(`theme.${mode}`) }))} value={fixed ?? appearance} disabled={!!fixed} wide={wide}
      onChange={(mode) => run(changeTheme({ appearance: mode }), t)}
    />
  );
}

export function BuiltinThemes() {
  const t = useT();
  const themeId = useTheme((state) => state.themeId);
  return (Object.keys(builtinThemes) as BuiltinTheme[]).map((id) => <ThemeTile key={id} id={id} name={t(`theme.${id}`)} selected={themeId === id} />);
}

export function AppearanceSettings() {
  const t = useT();
  const { tone: picked, size, toolIcons, themeId, themes, theme } = useTheme();
  const range = useShell((state) => state.recentRange);
  const fixed = useTheme(fixedMode);
  const oneTone = !!theme && !theme.strong;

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
      <Preview />
      <SettingsGroup title={t("theme.display")}>
        <SettingsRow label={t("theme.mode")} hint={fixed && t("theme.modeFixed")}>
          <ModeChoice />
        </SettingsRow>
        <SettingsRow label={t("theme.tone")} hint={oneTone && t("theme.toneFixed")}>
          <Segmented
            label={t("theme.tone")} options={TONES.map((value) => ({ value, label: t(`theme.${value}`) }))} value={effectiveTone({ tone: picked, theme })} disabled={oneTone}
            onChange={(value) => run(changeTheme({ tone: value }), t)}
          />
        </SettingsRow>
        <SettingsRow label={t("theme.size")}>
          <Segmented
            label={t("theme.size")} options={SIZES.map((value) => ({ value, label: t(`theme.size.${value}`) }))} value={size}
            onChange={(value) => run(changeTheme({ size: value }), t)}
          />
        </SettingsRow>
        <SettingsRow label={t("theme.toolIcons")}>
          <Segmented
            label={t("theme.toolIcons")} options={TOOL_ICONS.map((value) => ({ value, label: t(`theme.toolIcons.${value}`) }))} value={toolIcons}
            onChange={(value) => run(changeTheme({ toolIcons: value }), t)}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("theme.theme")} bodyClassName="p-4">
        <div role="radiogroup" aria-label={t("theme.theme")} className="grid grid-cols-3 gap-3 @min-[640px]:grid-cols-6">
          <BuiltinThemes />
          {themes.map(({ id, name }) => <ThemeTile key={id} id={id} name={name} selected={themeId === id} />)}
        </div>
      </SettingsGroup>
      <SettingsGroup title={t("theme.custom")}>
        <SettingsRow label={t("theme.accent")} hint={t("theme.accentHint")}><Accents /></SettingsRow>
        <Wall />
      </SettingsGroup>
      <SettingsGroup title={t("theme.file")}>
        <SettingsRow label={t("theme.share")} hint={t("theme.hint")}>
          <Button onClick={() => run(pickFile(), t)}>{t("theme.import")}</Button>
          <Button onClick={() => run(window.tenon!.exportTheme(), t)}>{t("theme.export")}</Button>
        </SettingsRow>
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
