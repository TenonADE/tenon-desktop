// 基础说明和提问卡按电脑保存。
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
    <>
      <SettingsGroup title={t("instructions.title")} description={t("instructions.desc")}>
        <Toggle label={t("instructions.base")} description={t("instructions.baseDesc")} checked={instructionSettings?.base} disabled={!online || saving}
          onChange={(base) => void save({ base })} />
      </SettingsGroup>
      {features.questionCards && features.questionBatches && (
        <SettingsGroup title={t("instructions.questions")}>
          <Toggle label={t("instructions.cards")} description={t("instructions.cardsDesc")} checked={instructionSettings?.questionCards}
            disabled={!online || saving} onChange={(questionCards) => void save({ questionCards })} />
        </SettingsGroup>
      )}
    </>
  );
}
