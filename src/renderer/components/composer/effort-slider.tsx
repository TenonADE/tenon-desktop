import type { ModelOptionDescriptor } from "@tenonade/protocol";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { choiceLabel, optionLabel } from "@/lib/session-config";

/** 不设上限的一档，不在滑杆上，单独一个按钮。 */
const ENDLESS = "persistent";

/** 思考深度：拖动、点按或用方向键选一档。 */
export function EffortSlider({ option, value, onChange }: { option: Extract<ModelOptionDescriptor, { type: "select" }>; value: string; onChange(value: string): void }) {
  const t = useT();
  const label = optionLabel(option);
  const steps = option.options.filter(({ id }) => id !== ENDLESS);
  const chosen = option.options.find(({ id }) => id === value);
  const name = chosen && choiceLabel(option, chosen);
  const endless = value === ENDLESS;
  const last = steps.length - 1;
  const at = endless ? last : Math.max(0, steps.findIndex(({ id }) => id === value));
  // 滑块半径 12px，两端的档位不会越出滑槽。
  const place = (index: number) => `calc(12px + ${index / Math.max(1, last)} * (100% - 24px))`;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-2 text-meta"><span className="text-fg-muted">{label}</span><span className="font-medium text-fg">{name}</span></div>
      <div className="flex items-center gap-2">
        {last > 0 && (
          <div className={cn("relative h-6 min-w-0 flex-1 rounded-full bg-field has-focus-visible:ring-2 has-focus-visible:ring-focus", endless && "opacity-50")}>
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `calc(${place(at)} + 12px)` }} />
            {steps.map(({ id }, index) => (
              <span key={id} className={cn("absolute top-1/2 size-1 -translate-1/2 rounded-full", index < at ? "bg-accent-fg/60" : "bg-fg-subtle")} style={{ left: place(index) }} />
            ))}
            <span className="absolute top-1/2 size-5 -translate-1/2 rounded-full bg-raised shadow-1" style={{ left: place(at) }} />
            <input
              type="range" aria-label={label} aria-valuetext={name} min={0} max={last} step={1} value={at}
              onChange={(event) => onChange(steps[Number(event.target.value)]!.id)}
              // 从不设上限点回最右一档时，数值没变，不会触发 change。
              onClick={() => { if (endless) onChange(steps[at]!.id); }}
              className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
            />
          </div>
        )}
        {option.options.some(({ id }) => id === ENDLESS) && (
          <button
            type="button" aria-label={t("option.endless")} title={t("option.endless")} aria-pressed={endless}
            onClick={() => onChange(endless ? option.defaultValue ?? steps[last]?.id ?? ENDLESS : ENDLESS)}
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full bg-field text-title leading-none text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus",
              endless && "bg-accent text-accent-fg hover:text-accent-fg",
            )}
          >
            <span aria-hidden>∞</span>
          </button>
        )}
      </div>
    </div>
  );
}
