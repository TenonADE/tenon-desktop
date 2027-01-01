import type { ReactNode } from "react";
import type { ProjectAvatarShape, ProjectImageBackground, ProjectLetterColor } from "@tenonade/protocol";
import { CheckIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { AVATAR_COLORS, avatarGradient, previewFill } from "@/lib/project-avatar";

const section = "mt-3 border-t border-line-subtle pt-3";
const focus = "rounded-full outline-offset-2 outline-focus focus-visible:outline-2";

export function ShapePicker({ value, allowNone = false, onChange, children }: {
  value: ProjectAvatarShape; allowNone?: boolean; onChange(shape: ProjectAvatarShape): void; children(shape: ProjectAvatarShape): ReactNode;
}) {
  const t = useT();
  const options: readonly ProjectAvatarShape[] = allowNone
    ? ["circle", "roundedSquare", "octagon", "none"]
    : ["circle", "roundedSquare", "octagon"];
  const active = !allowNone && value === "none" ? "circle" : value;
  return (
    <div role="group" aria-label={t("project.shape")} className={`${section} flex items-center gap-3`}>
      <span className="shrink-0 font-semibold">{t("project.shape")}</span>
      <div className={`grid flex-1 gap-2 ${allowNone ? "grid-cols-4" : "grid-cols-3"}`}>
        {options.map(shape => (
          <button key={shape} type="button" aria-pressed={active === shape} onClick={() => onChange(shape)}
            className="flex min-h-12 items-center justify-center gap-1.5 rounded-md bg-sunken px-1 py-1 text-meta outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-link aria-pressed:inset-ring-2 aria-pressed:inset-ring-link">
            {children(shape)}
            <span>{t(`project.shape.${shape}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function LetterBackground({ value, automatic, onChange }: {
  value?: ProjectLetterColor; automatic: ProjectLetterColor; onChange(color: ProjectLetterColor | null): void;
}) {
  const t = useT();
  const label = (color: ProjectLetterColor) => color === "olive" || color === "slate" || color === "pink"
    ? t(`project.color.${color}`) : t(`avatar.color.${color}`);
  return (
    <div role="group" aria-label={t("project.background")} className={section}>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold">{t("project.background")}</span>
        <span className="text-meta text-fg-subtle">{value ? label(value) : `${t("project.kind.auto")} · ${label(automatic)}`}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <button type="button" aria-pressed={!value} onClick={() => onChange(null)}
          className={`${focus} h-8 bg-field px-4 text-meta font-medium text-fg-muted aria-pressed:bg-selected aria-pressed:text-link aria-pressed:inset-ring-2 aria-pressed:inset-ring-link`}>
          {t("project.kind.auto")}
        </button>
        {AVATAR_COLORS.map(color => (
          <button key={color} type="button" aria-label={label(color)} title={label(color)} aria-pressed={value === color}
            className={`${focus} grid size-8 place-items-center text-white enabled:hover:brightness-105`}
            style={{ background: avatarGradient(color) }} onClick={() => onChange(color)}>
            {value === color && <CheckIcon className="size-icon" />}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ImageBackground({ value, onChange }: {
  value?: ProjectImageBackground | null; onChange(color: ProjectImageBackground | null): void;
}) {
  const t = useT();
  return (
    <div role="group" aria-label={t("project.background")} className={section}>
      <p className="mb-2 font-semibold">{t("project.background")}</p>
      <div className="grid grid-cols-3 gap-2">
        {([null, "light", "dark"] as const).map(color => (
          <button key={color ?? "transparent"} type="button" aria-pressed={color === (value ?? null)} onClick={() => onChange(color)}
            className="flex h-9 items-center justify-center gap-2 rounded-md bg-sunken outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:text-link aria-pressed:inset-ring-2 aria-pressed:inset-ring-link">
            <span aria-hidden className="size-icon-nav rounded-full border border-line-strong" style={{ background: previewFill(color) }} />
            {t(`project.${color ?? "transparent"}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
