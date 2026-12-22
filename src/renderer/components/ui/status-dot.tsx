import { cn } from "@/lib/cn";

const tones = {
  waiting: "bg-status-waiting-dot animate-[tn-pulse_1.6s_ease-in-out_infinite]",
  error: "bg-status-error",
  running: "bg-status-running",
  interrupted: "border border-status-interrupted bg-transparent",
  background: "bg-status-background",
  starting: "bg-status-starting",
  unread: "bg-status-unread",
  success: "bg-status-success",
} as const;

export type StatusTone = keyof typeof tones;

export function StatusDot({ tone, className }: { tone: StatusTone; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", tones[tone], className)} />;
}
