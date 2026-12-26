// 基础说明与提问卡按电脑保存，合并在同一张卡片中。
import type { SetInstructionSettings } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, getInstructionSettings, setInstructionSettings } from "@/state/actions";
import type { HostState } from "@/state/store";
import { SettingsGroup } from "./group";

export function InstructionSetting({ host }: { host: HostState }) {
  const t = useT();
  const { id: hostId, instructionSettings, features } = host;
  const online = host.connection.status === "open";
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (online) getInstructionSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);

  async function save(change: Omit<SetInstructionSettings, "type">) {
    setSaving(true);
    try {
      await setInstructionSettings(hostId, change);
    } catch (error) {
      toastError(t("instructions.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup title={t("instructions.groupTitle")} description={t("instructions.desc")}>
      <Toggle
        label={t("instructions.base")}
        description={t("instructions.baseDesc")}
        checked={instructionSettings?.base}
        disabled={!online || saving}
        onChange={(base) => void save({ base })}
      />
      {features.questionCards && features.questionBatches && (
        <Toggle
          label={t("instructions.cards")}
          description={t("instructions.cardsDesc")}
          checked={instructionSettings?.questionCards}
          disabled={!online || saving}
          onChange={(questionCards) => void save({ questionCards })}
        />
      )}
    </SettingsGroup>
  );
}
