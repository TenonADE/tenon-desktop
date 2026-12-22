import type { PairingOfferResult } from "@tenonade/protocol";
import { Check, ChevronsUpDown, Copy, Laptop, Link2, MonitorSmartphone, Plus, Server } from "lucide-react";
import { useEffect, useState } from "react";
import type { Hosts, HostResult } from "../../../shared/bridge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import {
  Menu, MenuItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger,
} from "@/components/ui/menu";
import { PairLinkForm } from "@/components/pair-link-form";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { createPairingOffer, startClient } from "@/state/actions";
import { useApp } from "@/state/store";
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

/** 切换电脑的菜单和配对对话框。compact 为图标栏上的按钮，否则为侧栏底部的一行。 */
export function HostSwitcher({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const current = useApp((state) => state.host);
  const localPort = useApp((state) => state.localPort);
  const [menu, setMenu] = useState(false);
  const [hosts, setHosts] = useState<Hosts>();
  const [adding, setAdding] = useState(false);
  const [offer, setOffer] = useState<PairingOfferResult>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!menu) return;
    let active = true;
    window.tenon!.listHosts().then((next) => {
      if (active) setHosts(next);
    }, () => {
      if (!active) return;
      setMenu(false);
      toastError(t("host.listFailed"));
    });
    return () => { active = false; };
  }, [menu, t]);

  function dismiss() {
    setAdding(false);
    setOffer(undefined);
  }

  async function change(action: Promise<HostResult>) {
    setBusy(true);
    try {
      const result = await action;
      if (!result.ok) {
        toastError(t("host.switchFailed"), result.error);
        return;
      }
      dismiss();
      setHosts(undefined);
      startClient(false, result.current);
    } catch {
      toastError(t("host.switchFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function pair(link: string) {
    const result = await window.tenon!.pairHost(link);
    if (!result.ok) return result.error;
    dismiss();
    setHosts(undefined);
    startClient(false, result.current);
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
      <Menu open={menu} onOpenChange={setMenu}>
        {compact ? (
          <Tooltip content={t("sidebar.computers")} side="right">
            <MenuTrigger disabled={busy} aria-label={t("sidebar.computers")} className={railButton}><MonitorSmartphone /></MenuTrigger>
          </Tooltip>
        ) : (
          <MenuTrigger
            disabled={busy}
            aria-label={t("host.switchAria", { name: current?.name ?? t("common.localHost") })}
            className="flex h-7.5 w-full items-center gap-2 rounded-md px-1.5 text-left text-fg-body outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-45 data-popup-open:bg-hover [&_svg]:size-4 [&_svg]:shrink-0"
          >
            {current ? <Server /> : <Laptop />}
            <span className="min-w-0 flex-1 truncate">{current?.name ?? t("common.localHost")}</span>
            <ChevronsUpDown className="text-fg-subtle" />
          </MenuTrigger>
        )}
        <MenuPopup side={compact ? "right" : "top"} align={compact ? "end" : "start"}>
          <div className="w-60">
            <MenuLabel>{t("host.menuLabel")}</MenuLabel>
            <MenuRadioGroup value={current?.id ?? ""} onValueChange={(value) =>
              void change(window.tenon!.selectHost(value ? String(value) : null))}>
              <MenuRadioItem value="" closeOnClick><Laptop className="size-3.5" />{t("common.localHost")}</MenuRadioItem>
              {hosts?.paired.map((host) => (
                <MenuRadioItem key={host.id} value={host.id} closeOnClick>
                  <Server className="size-3.5 shrink-0" />
                  <span className="truncate">{host.name}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <div className="my-1 border-t border-line-subtle" />
            <MenuItem onClick={() => setAdding(true)}><Plus className="size-3.5" />{t("host.add")}</MenuItem>
            {!current && localPort && (
              <MenuItem onClick={() => void generate()}><Link2 className="size-3.5" />{t("host.generate")}</MenuItem>
            )}
          </div>
        </MenuPopup>
      </Menu>
      <Dialog open={adding || !!offer} onOpenChange={(open) => { if (!open && !busy) dismiss(); }}>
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
