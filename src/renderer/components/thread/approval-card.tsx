import { Check, ShieldQuestion, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { decideApproval } from "@/state/actions";
import type { ApprovalEntry } from "@/state/session-reducer";
import { Markdown } from "./markdown";

/** 内联在消息流里的审批卡。待处理时聚焦自身，Enter 允许、Esc 拒绝；处理完折叠成一行摘要。 */
export function ApprovalCard({ item, sessionId }: { item: ApprovalEntry; sessionId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const pending = item.decision === undefined;

  useEffect(() => {
    if (pending && document.activeElement?.tagName !== "TEXTAREA") ref.current?.focus();
  }, [pending]);

  if (!pending) {
    const allowed = item.decision === "allow";
    return (
      <div className="flex h-7 items-center gap-2 px-1.5 text-fg-muted">
        {allowed ? <Check className="size-3.5 shrink-0 text-status-success" /> : <X className="size-3.5 shrink-0 text-status-error" />}
        <span className="shrink-0 text-fg">{allowed ? "已允许" : "已拒绝"}</span>
        <span className="min-w-0 truncate text-xs">{item.prompt}</span>
      </div>
    );
  }

  return (
    <div className="py-1.5">
      <div
        ref={ref}
        tabIndex={0}
        onKeyDown={(event) => {
          // 焦点在按钮上时交给按钮自己处理，避免一次按键触发两个决定。
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter") void decideApproval(sessionId, item.approvalId, "allow");
          if (event.key === "Escape") void decideApproval(sessionId, item.approvalId, "deny");
        }}
        className="rounded-lg border border-status-waiting bg-status-waiting-surface p-3 outline-none focus-visible:ring-2 focus-visible:ring-status-waiting/40"
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-status-waiting">
          <ShieldQuestion className="size-3.5" />
          等待你审批
        </div>
        <Markdown text={item.prompt} />
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" onClick={() => void decideApproval(sessionId, item.approvalId, "deny")}>
            拒绝 <Kbd>Esc</Kbd>
          </Button>
          <Button size="sm" variant="primary" onClick={() => void decideApproval(sessionId, item.approvalId, "allow")}>
            允许 <Kbd>Enter</Kbd>
          </Button>
        </div>
      </div>
    </div>
  );
}
