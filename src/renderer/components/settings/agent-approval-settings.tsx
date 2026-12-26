// 上级 agent 审批的两个全局开关：普通会话（默认关）和 super agent（默认开）。协商到 agentApproval 才显示。
import { Toggle } from "@/components/ui/toggle";
import { setAgentApproval } from "@/state/actions";
import type { HostState } from "@/state/store";
import { useT } from "@/i18n";

export function AgentApprovalSettings({ host, disabled = false }: { host: HostState; disabled?: boolean }) {
  const t = useT();
  const { id: hostId, agentApproval: approval } = host;
  if (!host.features.agentApproval) return null;
  const locked = disabled || approval?.readOnly;
  return (
    <>
      <Toggle
        label={t("settings.agentApprovalSessions")}
        description={t("settings.agentApprovalSessionsDesc")}
        checked={approval?.sessions}
        disabled={locked}
        onChange={(sessions) => void setAgentApproval(hostId, { sessions })}
      />
      <Toggle
        label={t("settings.agentApprovalSuper")}
        description={t("settings.agentApprovalSuperDesc")}
        checked={approval?.superAgent}
        disabled={locked}
        onChange={(superAgent) => void setAgentApproval(hostId, { superAgent })}
      />
      {approval?.readOnly && <p role="note" className="pb-2 text-meta text-fg-muted">{t("settings.agentApprovalDenied")}</p>}
    </>
  );
}
