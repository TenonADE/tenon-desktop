// 全局设置：外观、语言、委派工具注入总开关、上级 agent 审批开关、跨机委派的配对与授权、插件（协商到 plugins 时）和 Runtime 列表。
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Toggle } from "@/components/ui/toggle";
import { setGlobalDelegationTools, setSettingsOpen } from "@/state/actions";
import { useApp } from "@/state/store";
import { AgentApprovalSettings } from "./agent-approval-settings";
import { AppearanceSettings } from "./appearance-settings";
import { LanguageSetting } from "./language-setting";
import { PeerPanel } from "./peer-panel";
import { PluginPanel } from "./plugin-panel";
import { RuntimePanel } from "./runtime-panel";
import { useT } from "@/i18n";

export function SettingsDialog() {
  const t = useT();
  const open = useApp((state) => state.settingsOpen);
  const global = useApp((state) => state.globalDelegationTools);
  const mock = useApp((state) => state.mock);
  const plugins = useApp((state) => state.features.plugins);
  return (
    <Dialog open={open} onOpenChange={setSettingsOpen}>
      <DialogPopup title={t("settings.title")} className="w-[min(640px,calc(100vw-48px))]">
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("theme.title")}</h3>
            <AppearanceSettings />
          </section>
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("language.title")}</h3>
            <LanguageSetting />
          </section>
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("settings.delegation")}</h3>
            <Toggle
              label={t("settings.delegationTools")}
              description={t("settings.delegationToolsDesc")}
              checked={global}
              onChange={(enabled) => void setGlobalDelegationTools(enabled)}
            />
            <AgentApprovalSettings />
          </section>
          {!mock && (
            <section>
              <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("settings.peers")}</h3>
              <PeerPanel />
            </section>
          )}
          {plugins && (
            <section>
              <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("settings.plugins")}</h3>
              <PluginPanel />
            </section>
          )}
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">{t("settings.runtime")}</h3>
            <RuntimePanel />
          </section>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
