import { cn } from "@/lib/cn";

export function ActivityDots({ running, className }: { running?: boolean; className?: string }) {
  return <span aria-hidden className={cn("activity-dots flex items-center justify-center gap-[2.5px]", className,
    running ? "hop text-status-running" : "text-fg-muted")}><i /><i /><i /></span>;
}
