// 全局设置：委派工具注入总开关和 Runtime 列表。
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { setGlobalDelegationTools, setSettingsOpen } from "@/state/actions";
import { useApp } from "@/state/store";
import { RuntimePanel } from "./runtime-panel";

/** 原生复选框加说明，作为设置里的开关。 */
export function Toggle({ label, description, checked, disabled, onChange }: {
  label: string; description?: string; checked: boolean | undefined; disabled?: boolean; onChange(checked: boolean): void;
}) {
  return (
    <label className="flex items-start gap-2 py-1">
      <input
        type="checkbox" aria-label={label} className="mt-0.5 accent-accent" checked={checked ?? false}
        disabled={disabled || checked === undefined} onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-[13px]">{label}</span>
        {description && <span className="block text-xs text-fg-muted">{description}</span>}
      </span>
    </label>
  );
}

export function SettingsDialog() {
  const open = useApp((state) => state.settingsOpen);
  const global = useApp((state) => state.globalDelegationTools);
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
          <section>
            <h3 className="mb-1 text-xs font-medium text-fg-subtle">Runtime</h3>
            <RuntimePanel />
          </section>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
