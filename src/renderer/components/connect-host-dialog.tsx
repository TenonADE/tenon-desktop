// 跨机委派涉及的主机还没和桌面端配对时的引导。daemon 之间的配对和授权不给桌面端访问权限，
// 桌面端要用自己的一次性邀请连接那台主机。
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { closeConnectHost, pairAndOpen } from "@/state/actions";
import { useApp } from "@/state/store";
import { PairLinkForm } from "./pair-link-form";
import { useT } from "@/i18n";

export function ConnectHostDialog() {
  const t = useT();
  const request = useApp((state) => state.connectHost);
  const name = request?.name ?? t("connectHost.defaultName");
  return (
    <Dialog open={!!request} onOpenChange={(open) => { if (!open) closeConnectHost(); }}>
      <DialogPopup
        title={t("connectHost.title", { name })}
        description={t(request?.role === "source" ? "connectHost.descSource" : "connectHost.descTarget", { name })}
      >
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-meta text-fg-muted">
          <li>{t("connectHost.step1", { name })}</li>
          <li>{t("connectHost.step2", { name })}</li>
        </ol>
        <PairLinkForm submitLabel={t("connectHost.submit")} onSubmit={pairAndOpen} />
      </DialogPopup>
    </Dialog>
  );
}
