import type { QuotaWindow } from "@tenonade/protocol";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { formatTime, quotaText } from "@/lib/runtime-status";
import { contextOf } from "@/state/session-reducer";
import { capitalize, sessionRuntime, useApp } from "@/state/store";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { ToolButton } from "./tool-button";

export const percent = (ratio: number) => Math.round(ratio * 100) + "%";
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const tone = (ratio: number) => ratio >= 0.8 && "text-status-waiting";

export function Bar({ ratio, className }: { ratio: number; className?: string }) {
  return (
    <span className={cn("block h-1 overflow-hidden rounded-full bg-selected", className, tone(ratio))}>
      <span className="block h-full rounded-full bg-current" style={{ width: `${Math.min(1, ratio) * 100}%` }} />
    </span>
  );
}

export function Ring({ ratio }: { ratio: number }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" strokeWidth="2.4" className="-rotate-90">
      <circle cx="7" cy="7" r="5.5" className="stroke-selected" />
      <circle cx="7" cy="7" r="5.5" stroke="currentColor" pathLength="1" strokeDasharray={`${Math.min(1, ratio)} 1`} />
    </svg>
  );
}

function Window({ window }: { window: QuotaWindow }) {
  const t = useT();
  const { usedRatio: ratio } = window;
  return (
    <div className="mt-2">
      <div className="flex justify-between gap-3 tabular-nums"><span>{window.label}</span><span className="text-fg-muted">{quotaText(window)}</span></div>
      {ratio !== undefined && <Bar ratio={ratio} className={cn("mt-1", ratio < 0.8 && "text-accent")} />}
      <div className="mt-0.5 text-[11px] text-fg-subtle">{t("usage.updatedAt", { time: formatTime(window.updatedAt) })}</div>
    </div>
  );
}

/** 任务的对话长度和所用助手的额度，没有数据的为 undefined。 */
export function useUsage(id: string) {
  const context = useApp(useShallow((state) => state.sessions[id] && contextOf(state.sessions[id])));
  const [harness, windows] = useApp(useShallow((state) => {
    const session = state.sessions[id]?.session;
    const runtime = session && sessionRuntime(state, session);
    return [runtime?.harness, runtime?.quota?.windows];
  }));
  return { context, full: context && context.used / context.limit, harness, windows };
}

/** 对话长度和额度，点开看同一份明细。没有数据的不显示。 */
export function Usage({ id }: { id: string }) {
  const t = useT();
  const { context, full, harness, windows } = useUsage(id);
  const used = windows?.flatMap((window) => window.usedRatio ?? []) ?? [];
  const highest = used.length ? Math.max(...used) : undefined;
  if (full === undefined && !windows?.length) return null;

  const details = (
    <PopoverPopup align="end" className="w-72 overflow-y-auto p-3 text-xs">
      {context && full !== undefined && (
        <section>
          <h3 className="mb-1 font-medium text-fg">{t("usage.context")}</h3>
          <div className="flex justify-between text-fg-muted tabular-nums">
            <span>{compact(context.used)} / {compact(context.limit)}</span><span>{percent(full)}</span>
          </div>
          <Bar ratio={full} className="mt-1.5" />
        </section>
      )}
      {!!windows?.length && (
        <section className="not-first:mt-3.5">
          <h3 className="font-medium text-fg">{t("usage.quotaOf", { name: capitalize(harness ?? "") })}</h3>
          {windows.map((window) => <Window key={window.id} window={window} />)}
        </section>
      )}
    </PopoverPopup>
  );
  const button = (label: string, ratio: number | undefined, className: string | undefined, content: ReactNode) => (
    <Popover>
      <Tooltip content={label}>
        <PopoverTrigger render={<ToolButton strip aria-label={ratio === undefined ? label : `${label} ${percent(ratio)}`}
          className={cn("tabular-nums", className, ratio !== undefined && tone(ratio))} />}>
          {content}
        </PopoverTrigger>
      </Tooltip>
      {details}
    </Popover>
  );
  return (
    <>
      {!!windows?.length && button(t("usage.quota"), highest, "@max-[560px]:hidden", highest === undefined ? t("usage.quota")
        : <><Bar ratio={highest} className="w-5" />{percent(highest)}</>)}
      {full !== undefined && button(t("usage.context"), full, undefined,
        <><Ring ratio={full} /><span className="@max-[400px]:hidden">{percent(full)}</span></>)}
    </>
  );
}
