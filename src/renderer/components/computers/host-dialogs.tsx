// 添加和移除电脑的弹窗，侧栏和设置共用。
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText, forgetPeer, getPeerGrant, pairHost, removeHost, setPeerEnabled } from "@/state/actions";
import { useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { PairLinkForm } from "../pair-link-form";

export function AddHostDialog() {
  const t = useT();
  const open = useShell((state) => state.addingHost);
  const close = () => useShell.setState({ addingHost: false });
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogPopup title={t("host.add")} description={t("host.addDesc")}>
        <PairLinkForm submitLabel={t("host.pairSubmit")} onSubmit={async (link) => {
          await pairHost(link);
          close();
        }} />
      </DialogPopup>
    </Dialog>
  );
}

/** 移除后本机也不再向它交办。它对本机的权限要另外撤销，所以仍保留它的登记。 */
async function disconnect(hostId: string) {
  if (useApp.getState().hosts.local.peers.some((peer) => peer.peerId === hostId)) {
    if (await getPeerGrant(hostId)) await setPeerEnabled(hostId, false);
    else await forgetPeer(hostId);
  }
  await removeHost(hostId);
}

export function RemoveHostDialog() {
  const t = useT();
  const hostId = useShell((state) => state.removingHost);
  const name = useApp((state) => state.hosts[hostId ?? ""]?.name) ?? "";
  const [busy, setBusy] = useState(false);
  const close = () => useShell.setState({ removingHost: undefined });
  const remove = async () => {
    setBusy(true);
    try {
      await disconnect(hostId!);
      close();
    } catch (error) {
      toastError(t("host.removeFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!hostId} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPopup title={t("host.removeTitle", { name })} description={t("host.removeDesc")}>
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>{t("host.remove")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
