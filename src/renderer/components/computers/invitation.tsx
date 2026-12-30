import type { PairingOfferResult, TrustedClient } from "@tenonade/protocol";
import { sharePairingLink } from "@tenonade/protocol/connection";
import { memo, useEffect, useState } from "react";
import { encode } from "uqr";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { CheckIcon, CopyIcon, ShieldWarningIcon } from "@/components/ui/icons.gen";
import { HostIcon } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { createPairingOffer, errorCode, errorText, getLanStatus, getRelayStatus, listTrustedClients, setLanEnabled } from "@/state/actions";
import { useShell } from "@/state/shell";
import { LOCAL_HOST, useApp } from "@/state/store";
import { AutostartHint } from "../settings/background-setting";

/** 固定白底黑码，四周留 4 格，不随主题变化，深色下也能扫。倒计时每秒重渲染，不重新生成。 */
const QrCode = memo(function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 4 });
  const path = data.flatMap((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : "")).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} width={size * 4} shapeRendering="crispEdges" className="max-w-full max-h-64 self-center rounded-md bg-white">
      <path d={path} fill="black" />
    </svg>
  );
});

export function Offer({ offer }: { offer: PairingOfferResult }) {
  const t = useT();
  const [now, setNow] = useState(Date.now);
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  const seconds = Math.max(0, Math.ceil((offer.expiresAt - now) / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!seconds) return <p role="status" className="py-4 text-center text-fg-muted">{t("host.expired")}</p>;
  const link = sharePairingLink(offer.link);
  const online = link.startsWith("https:");
  const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-center text-fg-muted">{t(online ? "invite.anywhere" : "host.route.lan")}</p>
      <QrCode text={link} label={t("host.qrLabel")} />
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button variant="primary" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopy("copied"); }
          catch { setCopy("manual"); }
        }}>
          {copy === "copied" ? <CheckIcon /> : <CopyIcon />}{t(copy === "copied" ? "host.copied" : "host.copyLink")}
        </Button>
        <span className="text-meta text-fg-muted tabular-nums">{t("host.expiresIn", { time })}</span>
      </div>
      {copy === "manual" && <label className="w-full text-meta text-fg-muted">{t("host.copyManually")}
        <textarea readOnly spellCheck={false} aria-label={t("host.offerLabel")} value={link} rows={3}
          className="selectable mt-1 w-full resize-none rounded-md bg-field p-2 font-mono text-code break-all" />
      </label>}
    </div>
  );
}

function Invitation() {
  const t = useT();
  const features = useApp(state => state.hosts.local.features);
  const [offer, setOffer] = useState<{ ticket: PairingOfferResult; before: TrustedClient[] }>();
  const [connected, setConnected] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);

  // 手机配对不会发送电脑间的委派事件。仅在展示邀请期间刷新本机受信设备。
  useEffect(() => {
    if (!offer) return;
    let stopped = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped || pending || document.hidden) return;
      clearTimeout(timer);
      pending = true;
      const clients = await listTrustedClients().catch(() => undefined);
      pending = false;
      if (stopped) return;
      const paired = clients?.find(client => !offer.before.some(old => old.clientId === client.clientId && old.pairedAt === client.pairedAt));
      if (paired) {
        setOffer(undefined);
        setConnected(paired.name);
        return;
      }
      // 最小化时不轮询。恢复可见时即使已经过期也补读一次。
      const remaining = offer.ticket.expiresAt - Date.now();
      if (remaining > 0) timer = setTimeout(poll, Math.min(3000, remaining));
      else document.removeEventListener("visibilitychange", poll);
    };
    timer = setTimeout(poll, 3000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [offer]);

  async function generate(crossNetwork: boolean) {
    setBusy(true);
    setError(undefined);
    setOnline(crossNetwork);
    setConnected(undefined);
    setOffer(undefined);
    try {
      const before = await listTrustedClients();
      // 旧后台没有跨网准备命令，保留已配置的连接方式。
      if (!features.relayEnrollment) {
        const relay = features.relayControl && await getRelayStatus();
        if ((!relay || !relay.enabled) && !(await getLanStatus()).enabled) await setLanEnabled(true);
      }
      const ticket = await createPairingOffer(features.relayEnrollment ? crossNetwork : undefined);
      setOffer({ before, ticket });
    } catch (e) {
      setError(errorCode(e) === "RelayUnavailable" ? t("invite.unavailable") : errorText(e));
    } finally {
      setBusy(false);
      void getLanStatus().catch(() => undefined);
      if (features.relayControl) void getRelayStatus().catch(() => undefined);
    }
  }

  const active = !!offer || !!connected;
  return (
    <div className="flex flex-col gap-3.5">
      {connected && <p role="status" className="flex items-center gap-2 py-3"><CheckIcon />{t("invite.connected", { name: connected })}</p>}
      {offer && <Offer key={offer.ticket.link} offer={offer.ticket} />}
      {!active && <p className="text-fg-muted">{t(features.relayEnrollment ? "invite.prepare" : "network.offerDesc")}</p>}
      {error && <p role="alert" className="text-meta text-status-error">{error}</p>}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant={active ? "ghost" : "primary"} disabled={busy} onClick={() => void generate(active ? online : true)}>
          {t(busy ? "invite.preparing" : active ? "network.regenerate" : features.relayEnrollment ? "invite.online" : "network.generate")}
        </Button>
        {!active && features.relayEnrollment && <Button disabled={busy} onClick={() => void generate(false)}>{t("invite.lan")}</Button>}
      </div>
      {!connected && <div className="flex flex-wrap justify-center gap-3 text-meta">
        <a className="text-link hover:underline" href="https://github.com/TenonADE/tenon-releases/releases" target="_blank" rel="noopener noreferrer">{t("invite.download")}</a>
        {(!offer || offer.ticket.link.includes("&relay=")) && <a className="text-link hover:underline" href="https://app.tenon.fans/" target="_blank" rel="noopener noreferrer">{t("invite.web")}</a>}
      </div>}
      <p className="flex gap-2 border-t border-line-subtle pt-3 text-meta text-fg-muted">
        <ShieldWarningIcon className="size-icon shrink-0" />{t("invite.trust")}
      </p>
      {active && <AutostartHint />}
    </div>
  );
}

export function InviteDialog() {
  const t = useT();
  const open = useShell(state => !!state.invitingHost);
  const name = useApp(state => state.hosts.local.name);
  return (
    <Dialog open={open} onOpenChange={next => useShell.setState({ invitingHost: next })}>
      <DialogPopup title={t("invite.title", { name })} leading={<HostIcon hostId={LOCAL_HOST} />}
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto">
        {open && <Invitation />}
      </DialogPopup>
    </Dialog>
  );
}
