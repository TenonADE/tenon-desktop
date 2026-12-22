import type { PairingOfferResult } from "@tenonade/protocol";
import { Check, ChevronsUpDown, Copy, Laptop, Link2, MonitorSmartphone, Plus, Server } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import {
  Menu, MenuItem, MenuLabel, MenuPopup, MenuTrigger,
} from "@/components/ui/menu";
import { PairLinkForm } from "@/components/pair-link-form";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { createPairingOffer, newDraft, pairHost } from "@/state/actions";
import { hostName, LOCAL_HOST, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { railButton } from "../rail-button";

function Offer({ offer }: { offer: PairingOfferResult }) {
  const t = useT();
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const seconds = Math.max(0, Math.ceil((offer.expiresAt - now) / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!seconds) return <p className="text-status-error">{t("host.expired")}</p>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(offer.link);
      setCopied(true);
    } catch {
      toastError(t("common.copyFailed"), t("host.copyManually"));
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <textarea
        readOnly spellCheck={false} aria-label={t("host.offerLabel")} value={offer.link} rows={4}
        className="selectable resize-none rounded-md border border-line bg-sunken p-2 font-mono text-xs break-all"
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-fg-muted tabular-nums">
          {t("host.expiresIn", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
        </span>
        <Button variant="primary" onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}{copied ? t("host.copied") : t("host.copyLink")}
        </Button>
      </div>
    </div>
  );
}

/** 从已连接电脑新建任务，或用一次性邀请添加电脑。 */
export function HostMenu({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const [adding, setAdding] = useState(false);
  const [offer, setOffer] = useState<PairingOfferResult>();

  function dismiss() {
    setAdding(false);
    setOffer(undefined);
  }

  async function pair(link: string) {
    await pairHost(link);
    dismiss();
  }

  async function generate() {
    try {
      setOffer(await createPairingOffer());
    } catch (cause) {
      toastError(t("host.offerFailed"), cause instanceof Error ? cause.message : undefined);
    }
  }

  return (
    <>
      <Menu>
        {compact ? (
          <Tooltip content={t("sidebar.computers")} side="right">
            <MenuTrigger aria-label={t("sidebar.computers")} className={railButton}><MonitorSmartphone /></MenuTrigger>
          </Tooltip>
        ) : (
          <MenuTrigger
            aria-label={t("host.menuLabel")}
            className="flex h-7.5 w-full items-center gap-2 rounded-md px-1.5 text-left text-fg-body outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-45 data-popup-open:bg-hover [&_svg]:size-4 [&_svg]:shrink-0"
          >
            <MonitorSmartphone />
            <span className="min-w-0 flex-1 truncate">{t("sidebar.computers")}</span>
            <ChevronsUpDown className="text-fg-subtle" />
          </MenuTrigger>
        )}
        <MenuPopup side={compact ? "right" : "top"} align={compact ? "end" : "start"}>
          <div className="w-60">
            <MenuLabel>{t("host.newTaskOn")}</MenuLabel>
            {Object.values(hosts).map((host) => (
              <MenuItem key={host.id} disabled={host.connection.status !== "open"} onClick={() => newDraft({ hostId: host.id })}>
                {host.id === LOCAL_HOST ? <Laptop className="size-3.5" /> : <Server className="size-3.5" />}
                <span className="truncate">{hostName(host)}</span>
              </MenuItem>
            ))}
            <div className="my-1 border-t border-line-subtle" />
            <MenuItem onClick={() => setAdding(true)}><Plus className="size-3.5" />{t("host.add")}</MenuItem>
            {hosts.local.connection.status === "open" && hosts.local.lanStatus?.enabled && (
              <MenuItem onClick={() => void generate()}><Link2 className="size-3.5" />{t("host.generate")}</MenuItem>
            )}
          </div>
        </MenuPopup>
      </Menu>
      <Dialog open={adding || !!offer} onOpenChange={(open) => { if (!open) dismiss(); }}>
        {offer ? (
          <DialogPopup title={t("host.offerTitle")} description={t("host.offerDesc")}>
            <Offer offer={offer} />
          </DialogPopup>
        ) : (
          <DialogPopup
            title={t("host.add")}
            description={t("host.addDesc")}
          >
            <PairLinkForm submitLabel={t("host.pairSubmit")} onSubmit={pair} />
          </DialogPopup>
        )}
      </Dialog>
    </>
  );
}
