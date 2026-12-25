// 要打开的对话在另一台电脑上，而这台还没连接它时的引导。能互相交办不等于能打开那边的对话，
// 桌面端要用自己的一次性邀请连接那台电脑。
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
          <li>{t("connectHost.step2")}</li>
          <li>{t("connectHost.step3")}</li>
        </ol>
        <PairLinkForm submitLabel={t("connectHost.submit")} onSubmit={pairAndOpen} />
      </DialogPopup>
    </Dialog>
  );
}
