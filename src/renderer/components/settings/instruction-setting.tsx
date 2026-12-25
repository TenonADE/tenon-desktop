// 基础说明的开关：每台电脑各存一份。
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, getInstructionSettings, setInstructionSettings } from "@/state/actions";
import type { HostState } from "@/state/store";
import { SettingsGroup } from "./group";

export function InstructionSetting({ host }: { host: HostState }) {
  const t = useT();
  const { id: hostId } = host;
  const online = host.connection.status === "open";
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (online) getInstructionSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);

  async function save(base: boolean) {
    setSaving(true);
    try {
      await setInstructionSettings(hostId, base);
    } catch (error) {
      toastError(t("instructions.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup title={t("instructions.title")} description={t("instructions.desc")}>
      <Toggle label={t("instructions.base")} description={t("instructions.baseDesc")} checked={host.baseInstructions} disabled={!online || saving}
        onChange={(base) => void save(base)} />
    </SettingsGroup>
  );
}
