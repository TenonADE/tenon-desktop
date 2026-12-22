// 总管自动整理对话的阈值：每台电脑各存一份。
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { composerHost, useApp } from "@/state/store";
import { getContextSettings, setContextSettings } from "@/state/usage";
import { ComputerSelect, selectClass, SettingsGroup } from "./group";

/** 100 表示关闭。 */
const OFF = 100;
const CHOICES = Array.from({ length: 11 }, (_, at) => 50 + at * 5);

export function ContextSetting() {
  const t = useT();
  const hosts = Object.values(useApp((state) => state.hosts))
    .filter((host) => host.connection.status === "open" && host.features.contextRefresh);
  const [picked, setPicked] = useState(() => composerHost(useApp.getState()).id);
  const [saving, setSaving] = useState(false);
  const host = hosts.find(({ id }) => id === picked) ?? hosts[0];
  const hostId = host?.id;
  useEffect(() => {
    if (hostId) getContextSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, t]);
  if (!host || !hostId) return null;
  const { autoRefreshPercent: percent } = host;
  // 用命令行可以设成任意整数，照样列出。
  const choices = percent === undefined || CHOICES.includes(percent) ? CHOICES : [...CHOICES, percent].toSorted((a, b) => a - b);

  async function save(next: number) {
    setSaving(true);
    try {
      await setContextSettings(hostId!, next);
    } catch (error) {
      toastError(t("tidy.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup title={t("tidy.title")} description={t("tidy.desc")}>
      <ComputerSelect hosts={hosts} value={hostId} onChange={setPicked} />
      <label className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1">{t("tidy.percent")}</span>
        <select aria-label={t("tidy.percent")} className={selectClass} disabled={saving || percent === undefined} value={percent ?? ""}
          onChange={(event) => void save(Number(event.target.value))}>
          {percent === undefined && <option value="" />}
          {choices.map((value) => <option key={value} value={value}>{value === OFF ? t("tidy.off") : `${value}%`}</option>)}
        </select>
      </label>
    </SettingsGroup>
  );
}
