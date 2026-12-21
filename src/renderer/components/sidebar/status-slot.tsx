import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { Tooltip } from "@/components/ui/tooltip";
import type { RowStatus } from "@/lib/row-status";
import { useT } from "@/i18n";

const labels = {
  waiting: "status.waiting",
  error: "status.error",
  running: "status.running",
  interrupted: "status.interrupted",
  background: "status.background",
  starting: "status.starting",
  unread: "status.unread",
} as const;

/** 会话行尾固定宽度的状态槽，一次只显示一种状态。 */
export function StatusSlot({ status }: { status: RowStatus }) {
  const t = useT();
  let content = null;
  if (status === "running") content = <Spinner className="text-status-running" />;
  else if (status === "starting") content = <Spinner className="text-status-starting" />;
  else if (status !== "idle") content = <StatusDot tone={status} />;
  const label = status === "idle" ? "" : t(labels[status]);
  return (
    <span className="flex w-4 shrink-0 items-center justify-center">
      {content && (
        <Tooltip content={label} side="right">
          <span className="flex size-4 items-center justify-center" aria-label={label}>
            {content}
          </span>
        </Tooltip>
      )}
    </span>
  );
}
