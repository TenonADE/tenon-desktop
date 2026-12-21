// 上级 agent 审批的两个全局开关：普通会话（默认关）和 super agent（默认开）。协商到 agentApproval 才显示。
import { Toggle } from "@/components/ui/toggle";
import { setAgentApproval } from "@/state/actions";
import { useApp } from "@/state/store";
import { useT } from "@/i18n";

export function AgentApprovalSettings() {
  const t = useT();
  const supported = useApp((state) => state.features.agentApproval);
  const approval = useApp((state) => state.agentApproval);
  if (!supported) return null;
  return (
    <>
      <Toggle
        label={t("settings.agentApprovalSessions")}
        description={t("settings.agentApprovalSessionsDesc")}
        checked={approval?.sessions}
        disabled={approval?.readOnly}
        onChange={(sessions) => void setAgentApproval({ sessions })}
      />
      <Toggle
        label={t("settings.agentApprovalSuper")}
        description={t("settings.agentApprovalSuperDesc")}
        checked={approval?.superAgent}
        disabled={approval?.readOnly}
        onChange={(superAgent) => void setAgentApproval({ superAgent })}
      />
      {approval?.readOnly && <p role="note" className="text-xs text-fg-muted">{t("settings.agentApprovalDenied")}</p>}
    </>
  );
}
