// 总管自动整理对话的阈值：每台电脑各存一份。
import { useEffect, useRef, useState } from "react";
import { selectClass } from "@/components/ui/field";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import type { HostState } from "@/state/store";
import { getContextSettings, setContextSettings } from "@/state/usage";
import { SettingsGroup, SettingsRow } from "./group";

/** 100 表示关闭。 */
const OFF = 100;
const CHOICES = Array.from({ length: 11 }, (_, at) => 50 + at * 5);

export function ContextSetting({ host }: { host: HostState }) {
  const t = useT();
  const { id: hostId, autoRefreshPercent: percent } = host;
  const online = host.connection.status === "open";
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (online) getContextSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);
  const group = useRef<HTMLElement>(null);
  // 从总管设置页过来时，滚到这里。
  useEffect(() => {
    if (!useShell.getState().tidyHost) return;
    useShell.setState({ tidyHost: undefined });
    group.current?.scrollIntoView();
  }, []);
  // 用命令行可以设成任意整数，照样列出。
  const choices = percent === undefined || CHOICES.includes(percent) ? CHOICES : [...CHOICES, percent].toSorted((a, b) => a - b);

  async function save(next: number) {
    setSaving(true);
    try {
      await setContextSettings(hostId, next);
    } catch (error) {
      toastError(t("tidy.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsGroup ref={group} title={t("tidy.title")} description={t("tidy.desc")}>
      <SettingsRow label={t("tidy.percent")}>
        <select aria-label={t("tidy.percent")} className={selectClass} disabled={!online || saving || percent === undefined} value={percent ?? ""}
          onChange={(event) => void save(Number(event.target.value))}>
          {percent === undefined && <option value="" />}
          {choices.map((value) => <option key={value} value={value}>{value === OFF ? t("tidy.off") : `${value}%`}</option>)}
        </select>
      </SettingsRow>
    </SettingsGroup>
  );
}
