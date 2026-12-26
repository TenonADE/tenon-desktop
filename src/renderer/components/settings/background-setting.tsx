// 退出后保持运行、开机自启和命令行工具。只管理本机，从源码运行时不显示。
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { updateBackground, useBackground } from "@/state/background";
import type { BackgroundChange, BackgroundState } from "../../../shared/bridge";
import type { MessageKey } from "../../../shared/i18n";
import { SettingsGroup } from "./group";

function useUpdate() {
  const t = useT();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    updateBackground(window.tenon?.getBackground()).catch((error) => toastError(t("background.failed"), errorText(error)));
  }, [t]);
  async function update(request: Promise<BackgroundState | null>, failed: MessageKey) {
    setSaving(true);
    try {
      await updateBackground(request);
    } catch (error) {
      toastError(t(failed), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return { saving, update, change: (next: BackgroundChange) => void update(window.tenon!.setBackground(next), "background.failed") };
}

export function BackgroundSetting() {
  const t = useT();
  const state = useBackground((store) => store.state);
  const { saving, update, change } = useUpdate();
  if (!state) return null;
  const { tool } = state;
  return (
    <>
      <SettingsGroup title={t("background.title")} description={t("background.desc")}>
        <Toggle label={t("background.keep")} description={t("background.keepDesc")} checked={state.keepRunning} disabled={saving} onChange={(keepRunning) => change({ keepRunning })} />
        <Toggle label={t("background.autostart")} description={t("background.autostartDesc")} checked={state.autostart} disabled={saving} onChange={(autostart) => change({ autostart })} />
      </SettingsGroup>
      <SettingsGroup
        title={t("tool.title")}
        description={t("tool.desc")}
        action={!tool.installed && <Button size="sm" variant="raised" disabled={saving} onClick={() => void update(window.tenon!.installTool(), "tool.failed")}>{t("tool.install")}</Button>}
      >
        {tool.installed ? (
          <div className="py-3 text-meta text-fg-muted">
            <p className="selectable">{t("tool.installed", { path: tool.path })}</p>
            <p className="mt-2">{t("tool.notOnPath")}</p>
            <code className="selectable mt-2 block rounded-md bg-code-surface p-2 font-mono text-code">{'export PATH="$HOME/.local/bin:$PATH"'}</code>
          </div>
        ) : null}
      </SettingsGroup>
    </>
  );
}

/** 打开内网或 relay 访问后，还没有开机自启时提示一并打开。 */
export function AutostartHint() {
  const t = useT();
  const state = useBackground((store) => store.state);
  const { saving, change } = useUpdate();
  if (!state || state.autostart) return null;
  return (
    <div role="status" className="flex items-center gap-3 border-t border-line-subtle py-3">
      <p className="min-w-0 flex-1 text-meta text-fg-muted">{t("background.lanHint")}</p>
      <Button size="sm" disabled={saving} onClick={() => change({ autostart: true })}>{t("background.lanEnable")}</Button>
    </div>
  );
}
