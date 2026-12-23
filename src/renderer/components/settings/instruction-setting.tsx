// 基础说明的开关：每台电脑各存一份。
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, getInstructionSettings, setInstructionSettings } from "@/state/actions";
import { composerHost, useApp } from "@/state/store";
import { ComputerSelect, SettingsGroup } from "./group";

export function InstructionSetting() {
  const t = useT();
  const hosts = Object.values(useApp((state) => state.hosts))
    .filter((host) => host.connection.status === "open" && host.features.instructionSettings);
  const [picked, setPicked] = useState(() => composerHost(useApp.getState()).id);
  const [saving, setSaving] = useState(false);
  const host = hosts.find(({ id }) => id === picked) ?? hosts[0];
  const hostId = host?.id;
  useEffect(() => {
    if (hostId) getInstructionSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, t]);
  if (!host || !hostId) return null;

  async function save(base: boolean) {
    setSaving(true);
    try {
      await setInstructionSettings(hostId!, base);
    } catch (error) {
      toastError(t("instructions.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup title={t("instructions.title")} description={t("instructions.desc")}>
      <ComputerSelect hosts={hosts} value={hostId} onChange={setPicked} />
      <Toggle label={t("instructions.base")} description={t("instructions.baseDesc")} checked={host.baseInstructions} disabled={saving}
        onChange={(base) => void save(base)} />
    </SettingsGroup>
  );
}
