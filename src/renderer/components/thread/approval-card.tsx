import type { ApprovalDecision, ApprovalItem } from "@tenonade/protocol";
import { CheckIcon, XIcon } from "@/components/ui/icons.gen";
import type { MessageKey } from "../../../shared/i18n";
import { stepDetail, stepFiles } from "@/lib/steps";
import { openSession } from "@/state/actions";
import { answeredElsewhere, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { StepPaths } from "./file-link";
import { InfoRow, WaitingRow } from "./row";
import { useParentTool, useFileRoots } from "./scope";

const DECIDED_LABEL = {
  allowOnce: "approval.decidedAllowOnce",
  allowSession: "approval.decidedAllowSession",
  allowAlways: "approval.decidedAllowAlways",
  deny: "approval.decidedDeny",
  cancel: "approval.decidedCancel",
} as const satisfies Record<ApprovalDecision, MessageKey>;

/** 处理后的审批收成一行：允许或拒绝了什么、由谁决定、在哪台别的设备上决定。由上级批准时带上级会话标题（可点击跳转）和原因。 */
export function ApprovalRow({ item, sessionId }: { item: ApprovalItem; sessionId: string }) {
  const t = useT();
  const byAgent = item.decidedBy === "agent" ? item.decidedByAgent : undefined;
  const agentTitle = useApp((state) => (byAgent ? state.sessions[byAgent.sessionId]?.session?.title : undefined));
  const device = useApp((state) => answeredElsewhere(state, item.answeredOn));
  const tool = useParentTool(sessionId, item.parentItemId);
  const roots = useFileRoots(sessionId);
  if (item.status === "pending") return <WaitingRow />;

  const { decision } = item;
  const files = tool && stepFiles(tool);
  return (
    <InfoRow
      icon={decision?.startsWith("allow") ? <CheckIcon className="text-status-success" /> : <XIcon className="text-status-error" />}
      title={
        <>
          <span className="shrink-0 text-fg-body">
            {!decision ? t("common.expired") : device ? t(`${DECIDED_LABEL[decision]}On`, { name: device }) : t(DECIDED_LABEL[decision])}
          </span>
          {item.decidedBy === "unattended" && <span className="shrink-0 text-meta text-fg-subtle">{t("approval.byUnattended")}</span>}
          {byAgent && (
            <button
              type="button"
              onClick={() => openSession(byAgent.sessionId)}
              className="max-w-[40%] shrink-0 truncate text-meta underline decoration-line-strong underline-offset-2 hover:text-fg"
            >
              {t("approval.byAgent", { name: agentTitle || t("approval.agentFallback") })}
            </button>
          )}
          <span className="flex min-w-0 text-meta text-fg-subtle" title={[byAgent?.reason, item.prompt].filter(Boolean).join("\n")}>
            {byAgent && <span className="truncate">{byAgent.reason} · </span>}
            {files?.length ? <StepPaths files={files} roots={roots} /> : (
              <span className={tool?.kind === "execute" ? "truncate font-mono" : "truncate"}>{tool ? stepDetail(tool, roots) : item.prompt}</span>
            )}
          </span>
        </>
      }
    />
  );
}
