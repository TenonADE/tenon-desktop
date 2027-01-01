import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/cn";
import { quotaTone } from "@/lib/runtime-status";
import { contextOf } from "@/state/session-reducer";
import { sessionRuntime, useApp } from "@/state/store";

export { quotaTone };
export const percent = (ratio: number) => Math.round(ratio * 100) + "%";
export const formatSpeed = (speed: number) => speed < 10 ? speed.toFixed(1) : String(Math.round(speed));
/** 正常档位保持正文默认色，偏高（>70%）和接近用尽（>95%）才改色。 */
export const tone = (ratio: number) => (ratio > 0.7 ? quotaTone(ratio) : false);

export function Bar({ ratio, className }: { ratio: number; className?: string }) {
  return (
    <span className={cn("block h-1 overflow-hidden rounded-full bg-field", quotaTone(ratio), className)}>
      <span className="block h-full rounded-full bg-current" style={{ width: `${Math.min(1, ratio) * 100}%` }} />
    </span>
  );
}

export function Ring({ ratio }: { ratio: number }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" strokeWidth="2.4" className={cn("-rotate-90", quotaTone(ratio))}>
      <circle cx="7" cy="7" r="5.5" className="stroke-selected" />
      <circle cx="7" cy="7" r="5.5" stroke="currentColor" pathLength="1" strokeDasharray={`${Math.min(1, ratio)} 1`} />
    </svg>
  );
}

/** 任务的上下文占用和所用 Agent 的额度，没有数据的为 undefined。 */
export function useUsage(id: string) {
  const context = useApp(useShallow((state) => state.sessions[id] && contextOf(state.sessions[id])));
  const [harness, windows] = useApp(useShallow((state) => {
    const session = state.sessions[id]?.session;
    const runtime = session && sessionRuntime(state, session);
    return [runtime?.harness, runtime?.quota?.windows];
  }));
  return { context, full: context && context.used / context.limit, harness, windows };
}
