import { cn } from "@/lib/cn";
import type { RunState } from "@/lib/steps";

const TONES: Record<RunState, string> = {
  starting: "text-fg-subtle", thinking: "text-status-running", tool: "text-status-tool", agent: "text-status-background", waiting: "text-status-waiting-dot",
};

/** 进行中的标记：一对榫卯轮流亮两次，再转一圈。等用户处理时分开停着，动作见 thread.css。 */
export const RunMark = ({ state }: { state: RunState }) => (
  <svg aria-hidden data-run={state} viewBox="0 0 16 16" className={cn("tn-run size-icon shrink-0 overflow-visible", TONES[state])}>
    <path d="M3.6 3H6v3.2h3.1a.6.6 0 0 1 .6.6v2.4a.6.6 0 0 1-.6.6H6V13H3.6a1.2 1.2 0 0 1-1.2-1.2V4.2A1.2 1.2 0 0 1 3.6 3z" />
    <path d="M7.1 3h5.3a1.2 1.2 0 0 1 1.2 1.2v7.6a1.2 1.2 0 0 1-1.2 1.2H7.1v-2.1h3.1a.7.7 0 0 0 .7-.7V5.8a.7.7 0 0 0-.7-.7H7.1z" />
  </svg>
);
