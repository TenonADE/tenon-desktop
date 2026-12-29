// 每台电脑的两个协作开关：要不要协作，协作时要不要用户审批。
import { useEffect } from "react";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { loadGlobalDelegationTools, setGlobalDelegationTools } from "@/state/actions";
import type { HostState } from "@/state/store";
import { SettingsGroup } from "./group";

export function DelegationSettings({ host }: { host: HostState }) {
  const t = useT();
  const { id, globalDelegationTools: enabled, requireApproval } = host;
  const online = host.connection.status === "open";
  useEffect(() => {
    if (online) void loadGlobalDelegationTools(id);
  }, [id, online]);
  return (
    <SettingsGroup title={t("settings.delegationGroup")}>
      <Toggle
        label={t("settings.delegationTools")}
        description={t("settings.delegationToolsDesc")}
        checked={enabled}
        disabled={!online}
        onChange={(next) => void setGlobalDelegationTools(id, { enabled: next })}
      />
      {/* 旧版 Tenon 没有这一项。 */}
      {requireApproval !== undefined && (
        <Toggle
          label={t("settings.requireApproval")}
          description={t("settings.requireApprovalDesc")}
          checked={requireApproval}
          disabled={!online || !enabled}
          onChange={(next) => void setGlobalDelegationTools(id, { enabled: true, requireApproval: next })}
        />
      )}
    </SettingsGroup>
  );
}
