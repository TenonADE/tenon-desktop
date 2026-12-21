// 全局设置：委派工具注入总开关、跨机委派的配对与授权、插件（协商到 plugins 时）和 Runtime 列表。
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Toggle } from "@/components/ui/toggle";
import { setGlobalDelegationTools, setSettingsOpen } from "@/state/actions";
import { useApp } from "@/state/store";
import { PeerPanel } from "./peer-panel";
import { PluginPanel } from "./plugin-panel";
import { RuntimePanel } from "./runtime-panel";

export function SettingsDialog() {
  const open = useApp((state) => state.settingsOpen);
  const global = useApp((state) => state.globalDelegationTools);
  const mock = useApp((state) => state.mock);
  const plugins = useApp((state) => state.features.plugins);
  return (
    <Dialog open={open} onOpenChange={setSettingsOpen}>
      <DialogPopup title="设置" className="w-[min(640px,calc(100vw-48px))]">
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">委派</h3>
            <Toggle
              label="委派工具注入"
              description="总开关。关闭后所有会话都不注入委派工具，各会话的设置保留，重新打开后恢复。CLI 的 tenon delegate 不受影响。"
              checked={global}
              onChange={(enabled) => void setGlobalDelegationTools(enabled)}
            />
          </section>
          {!mock && (
            <section>
              <h3 className="mb-1 text-xs font-medium text-fg-subtle">跨机委派</h3>
              <PeerPanel />
            </section>
          )}
          {plugins && (
            <section>
              <h3 className="mb-1 text-xs font-medium text-fg-subtle">插件</h3>
              <PluginPanel />
            </section>
          )}
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">Runtime</h3>
            <RuntimePanel />
          </section>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
