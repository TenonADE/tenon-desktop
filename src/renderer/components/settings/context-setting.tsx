// 总管自动整理对话的阈值：每台电脑各存一份。
import { useEffect, useRef, useState } from "react";
import { selectClass } from "@/components/ui/field";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import { getContextSettings, setContextSettings } from "@/state/usage";
import { ComputerSelect, useSettingComputer, SettingsGroup } from "./group";

/** 100 表示关闭。 */
const OFF = 100;
const CHOICES = Array.from({ length: 11 }, (_, at) => 50 + at * 5);

export function ContextSetting() {
  const t = useT();
  const { hosts, host, online, setPicked } = useSettingComputer("contextRefresh");
  const [saving, setSaving] = useState(false);
  const hostId = host?.id;
  useEffect(() => {
    if (online && hostId) getContextSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);
  const group = useRef<HTMLElement>(null);
  // 从总管设置页过来时，选中那台电脑并滚到这里。
  useEffect(() => {
    const { tidyHost } = useShell.getState();
    if (!tidyHost) return;
    useShell.setState({ tidyHost: undefined });
    setPicked(tidyHost);
    group.current?.scrollIntoView();
  }, [setPicked]);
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
    <SettingsGroup ref={group} title={t("tidy.title")} description={t("tidy.desc")}>
      <ComputerSelect hosts={hosts} value={hostId} onChange={setPicked} />
      <label className="flex items-center gap-3 text-ui">
        <span className="min-w-0 flex-1">{t("tidy.percent")}</span>
        <select aria-label={t("tidy.percent")} className={selectClass} disabled={!online || saving || percent === undefined} value={percent ?? ""}
          onChange={(event) => void save(Number(event.target.value))}>
          {percent === undefined && <option value="" />}
          {choices.map((value) => <option key={value} value={value}>{value === OFF ? t("tidy.off") : `${value}%`}</option>)}
        </select>
      </label>
    </SettingsGroup>
  );
}
