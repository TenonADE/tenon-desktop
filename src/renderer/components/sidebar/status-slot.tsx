import { WarningIcon } from "@phosphor-icons/react";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { useT } from "@/i18n";

export const statusLabels = {
  waiting: "status.waiting",
  error: "status.error",
  running: "status.running",
  interrupted: "status.interrupted",
  background: "status.background",
  starting: "status.starting",
  unread: "status.unread",
} as const;

function Hop({ className }: { className: string }) {
  return <span aria-hidden className={cn("hop flex gap-[2.5px]", className)}><i /><i /><i /></span>;
}

export function StatusMark({ status }: { status: Exclude<RowStatus, "idle"> }) {
  switch (status) {
    case "waiting": return <StatusDot tone="waiting" className="animate-none ring-3 ring-status-waiting-surface" />;
    case "error": return <WarningIcon aria-hidden className="size-icon text-status-error" />;
    case "running": return <Hop className="text-status-running" />;
    case "background": return <Hop className="text-status-background" />;
    case "starting": return <Spinner className="text-status-starting" />;
    case "unread": return <StatusDot tone="unread" className="size-1.5" />;
    case "interrupted": return <StatusDot tone="interrupted" />;
  }
}

/** 任务行尾固定宽度的状态槽，一次只显示一种状态。 */
export function StatusSlot({ status }: { status: RowStatus }) {
  const t = useT();
  if (status === "idle") return <span className="w-4 shrink-0" />;
  return (
    <span role="img" aria-label={t(statusLabels[status])} className="flex size-icon-toolbar shrink-0 items-center justify-center">
      <StatusMark status={status} />
    </span>
  );
}
