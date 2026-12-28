// 系统代理开关按电脑保存，由那台电脑的 daemon 在启动 Agent 时读取。
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, getProxySettings, setProxySettings } from "@/state/actions";
import type { HostState } from "@/state/store";
import { SettingsGroup } from "./group";

export function ProxySetting({ host }: { host: HostState }) {
  const t = useT();
  const { id: hostId, systemProxy } = host;
  const online = host.connection.status === "open";
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (online) getProxySettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);

  async function save(system: boolean) {
    setSaving(true);
    try {
      await setProxySettings(hostId, system);
    } catch (error) {
      toastError(t("instructions.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup title={t("proxy.groupTitle")}>
      <Toggle
        label={t("proxy.system")}
        description={t("proxy.systemDesc")}
        checked={systemProxy}
        disabled={!online || saving}
        onChange={(system) => void save(system)}
      />
    </SettingsGroup>
  );
}
