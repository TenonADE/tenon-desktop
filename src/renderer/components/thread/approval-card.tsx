import type { ApprovalDecision, ApprovalItem } from "@tenonade/protocol";
import { Check, ShieldQuestion, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "../../../shared/i18n";
import { Kbd } from "@/components/ui/kbd";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { decideApproval, openSession } from "@/state/actions";
import { useApp } from "@/state/store";
import { Markdown } from "./markdown";
import { useT } from "@/i18n";

const OPTION_LABEL = {
  allowOnce: "approval.allowOnce",
  allowSession: "approval.allowSession",
  allowAlways: "approval.allowAlways",
  deny: "approval.deny",
  cancel: "approval.cancel",
} as const satisfies Record<ApprovalDecision, MessageKey>;

const DECIDED_LABEL = {
  allowOnce: "approval.decidedAllowOnce",
  allowSession: "approval.decidedAllowSession",
  allowAlways: "approval.decidedAllowAlways",
  deny: "approval.decidedDeny",
  cancel: "approval.decidedCancel",
} as const satisfies Record<ApprovalDecision, MessageKey>;

const ORDER: Record<ApprovalDecision, number> = { cancel: 0, deny: 1, allowAlways: 2, allowSession: 3, allowOnce: 4 };

const isAllow = (decision: ApprovalDecision) => decision.startsWith("allow");

/**
 * 内联在消息流里的审批卡，只列出 harness 提供的选项。待处理时聚焦自身，Enter 本次允许、Esc 拒绝；处理完折叠成一行摘要。
 * 上级会话判断中时照常可答；由上级批准时摘要带上级会话标题（可点击跳转）和原因。
 */
export function ApprovalCard({ item, sessionId }: { item: ApprovalItem; sessionId: string }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const pending = item.status === "pending";
  const online = useApp((state) => state.connection.status === "open");
  const byAgent = item.decidedBy === "agent" ? item.decidedByAgent : undefined;
  const agentTitle = useApp((state) => (byAgent ? state.sessions[byAgent.sessionId]?.session?.title : undefined));

  useEffect(() => {
    if (pending && document.activeElement?.tagName !== "TEXTAREA") ref.current?.focus();
  }, [pending]);

  if (!pending) {
    const decision = item.decision;
    const allowed = decision !== undefined && isAllow(decision);
    return (
      <div className="flex h-7 items-center gap-2 px-1.5 text-fg-muted">
        {allowed ? <Check className="size-3.5 shrink-0 text-status-success" /> : <X className="size-3.5 shrink-0 text-status-error" />}
        <span className="shrink-0 text-fg">{decision ? t(DECIDED_LABEL[decision]) : t("common.expired")}</span>
        {item.decidedBy === "unattended" && <Pill className="shrink-0">{t("approval.byUnattended")}</Pill>}
        {byAgent && (
          <button
            type="button"
            onClick={() => openSession(byAgent.sessionId)}
            className="max-w-[40%] shrink-0 truncate rounded-md border border-line-subtle px-1.5 text-xs hover:bg-hover hover:text-fg"
          >
            {t("approval.byAgent", { name: agentTitle || t("approval.agentFallback") })}
          </button>
        )}
        <span className="min-w-0 truncate text-xs" title={byAgent?.reason}>{byAgent ? `${byAgent.reason} · ${item.prompt}` : item.prompt}</span>
      </div>
    );
  }

  const decide = (decision: ApprovalDecision) => {
    if (online && item.options.includes(decision)) void decideApproval(sessionId, item.id, decision);
  };
  // 拒绝类靠左，允许类靠右，主按钮“本次允许”在最右。
  const options = [...item.options].sort((a, b) => ORDER[a] - ORDER[b]);

  return (
    <div className="py-1.5">
      <div
        ref={ref}
        tabIndex={0}
        onKeyDown={(event) => {
          // 焦点在按钮上时交给按钮自己处理，避免一次按键触发两个决定。
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter") decide("allowOnce");
          if (event.key === "Escape") decide("deny");
        }}
        className="rounded-lg border border-status-waiting bg-status-waiting-surface p-3 outline-none focus-visible:ring-2 focus-visible:ring-status-waiting/40"
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-status-waiting">
          <ShieldQuestion className="size-3.5" />
          {t("approval.waiting")}
          {item.mcpServerName && <span className="font-normal text-fg-muted">· {t("mcp.from", { name: item.mcpServerName })}</span>}
          {item.reviewingSession && (
            <span className="flex items-center gap-1 font-normal text-fg-muted">
              · <Spinner className="size-2.5" />{t("approval.reviewing")}
            </span>
          )}
        </div>
        <Markdown text={item.prompt} />
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {options.map((option) => (
            <Button
              key={option}
              size="sm"
              variant={option === "allowOnce" ? "primary" : "secondary"}
              onClick={() => decide(option)}
            >
              {t(OPTION_LABEL[option])}
              {option === "allowOnce" && <Kbd>Enter</Kbd>}
              {option === "deny" && <Kbd>Esc</Kbd>}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
