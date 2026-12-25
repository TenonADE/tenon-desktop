// 从本地目录安装前的预览：先看清单、全部贡献和估算附加内容，确认后才安装。
import type { PluginPreview } from "@tenonade/protocol";
import { ShieldWarningIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { localized, useT } from "@/i18n";
import { errorText, installPlugin } from "@/state/actions";
import { Contributions } from "./contributions";

export function PreviewDialog({ path, preview, onClose }: { path: string; preview: PluginPreview; onClose(): void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const { manifest } = preview;

  async function install() {
    setBusy(true);
    try {
      await installPlugin(path, preview.digest);
      onClose();
    } catch (error) {
      toastError(t("plugin.installFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup title={t("plugin.installTitle", { name: localized(manifest.name) })} description={t("plugin.from", { path })}>
        <div className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
          <div className="text-meta text-fg-muted">
            <div>{t("plugin.entry", { id: manifest.id, version: manifest.version, entry: manifest.entry })}</div>
            <div className="truncate font-mono" title={preview.digest}>{t("plugin.digest", { digest: preview.digest })}</div>
            <div>{t("plugin.estimateBefore")} <span className="text-fg tabular-nums">{preview.estimatedTokens}</span> {t("plugin.estimateAfter")}</div>
          </div>
          <Contributions manifest={manifest} />
          <p className="flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">
            <ShieldWarningIcon className="mt-px size-icon shrink-0" />
            {t("plugin.trust")}
          </p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
          <Button variant="primary" disabled={busy} onClick={() => void install()}>
            {busy && <Spinner />}{t("common.install")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
