import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { Tooltip } from "@/components/ui/tooltip";
import type { RowStatus } from "@/lib/row-status";

const labels: Record<RowStatus, string> = {
  waiting: "等待你",
  error: "出错",
  running: "运行中",
  interrupted: "已中断",
  background: "后台运行中",
  starting: "启动中",
  unread: "有未读回复",
  idle: "",
};

/** 会话行尾固定宽度的状态槽，一次只显示一种状态。 */
export function StatusSlot({ status }: { status: RowStatus }) {
  let content = null;
  if (status === "running") content = <Spinner className="text-status-running" />;
  else if (status === "starting") content = <Spinner className="text-status-starting" />;
  else if (status !== "idle") content = <StatusDot tone={status} />;
  return (
    <span className="flex w-4 shrink-0 items-center justify-center">
      {content && (
        <Tooltip content={labels[status]} side="right">
          <span className="flex size-4 items-center justify-center" aria-label={labels[status]}>
            {content}
          </span>
        </Tooltip>
      )}
    </span>
  );
}
