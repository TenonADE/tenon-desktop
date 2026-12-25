// 电脑与连接：谁能连接这台电脑，这台又连接了哪些电脑。监听、邀请和授权只管理本机。
import type { PairingOfferResult, PeerAccess, PeerGrant, PeerTarget, TrustedClient } from "@tenonade/protocol";
import { CheckIcon, CopyIcon, LinkSimpleIcon, PlusIcon, ShieldWarningIcon } from "@phosphor-icons/react";
import { memo, useEffect, useState } from "react";
import { encode } from "uqr";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { selectClass } from "@/components/ui/field";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { intlLocale, useT } from "@/i18n";
import { accessLabel, peerProblem } from "@/lib/peers";
import {
  createPairingOffer, errorCode, errorText, forgetPeer, getPeerGrant, listTrustedClients, pairHost, revokeTrustedClient, setLanEnabled, setPeerEnabled, setPeerGrant, setRelay,
} from "@/state/actions";
import { useShell } from "@/state/shell";
import { isScratch, LOCAL_HOST, useApp } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { PairLinkForm } from "../pair-link-form";
import { AutostartHint } from "./background-setting";
import { cardClass, SettingsGroup } from "./group";
import { RelaySetting } from "./relay-setting";

const ACCESS_DETAIL = {
  "read-only": "peer.detailReadOnly",
  collaborate: "peer.detailCollaborate",
  full: "peer.detailFull",
} as const satisfies Record<PeerAccess, MessageKey>;

const listClass = "flex flex-col gap-2";

/** 固定白底黑码，四周留 4 格，不随主题变化，深色下也能扫。倒计时每秒重渲染，不重新生成。 */
const QrCode = memo(function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 4 });
  const path = data.flatMap((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : "")).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} width={size * 4} shapeRendering="crispEdges" className="max-w-full self-center rounded-md bg-white">
      <path d={path} fill="black" />
    </svg>
  );
});

export function Offer({ offer }: { offer: PairingOfferResult }) {
  const t = useT();
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const seconds = Math.max(0, Math.ceil((offer.expiresAt - now) / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!seconds) return <p role="status" className="mt-3 text-meta text-status-error">{t("host.expired")}</p>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(offer.link);
      setCopied(true);
    } catch {
      toastError(t("common.copyFailed"), t("host.copyManually"));
    }
  };
  const { searchParams } = new URL(offer.link);
  const relay = searchParams.has("relay");
  const route = !relay ? "lan" : searchParams.has("addr") ? "both" : "relay";
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="text-meta text-fg-muted">{t(`host.route.${route}`)}</p>
      {relay && <p className="text-meta text-fg-muted">{t("host.relayUpgrade")}</p>}
      <QrCode text={offer.link} label={t("host.qrLabel")} />
      <textarea
        readOnly spellCheck={false} aria-label={t("host.offerLabel")} value={offer.link} rows={3}
        className="selectable resize-none rounded-md bg-field p-2 font-mono text-code break-all outline-none focus:inset-ring-2 focus:inset-ring-focus"
      />
      <div className="flex items-center justify-between">
        <span className="text-meta text-fg-muted tabular-nums">
          {t("host.expiresIn", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
        </span>
        <Button variant="primary" onClick={() => void copy()}>
          {copied ? <CheckIcon /> : <CopyIcon />}{copied ? t("host.copied") : t("host.copyLink")}
        </Button>
      </div>
    </div>
  );
}

function EditButton({ hostId, name, className }: { hostId: string; name: string; className?: string }) {
  const t = useT();
  return (
    <Button size="sm" className={className} aria-label={t("display.editOf", { name })} onClick={() => useShell.setState({ editing: { hostId } })}>
      {t("display.edit")}
    </Button>
  );
}

/** 这台电脑的名称、局域网和 relay 开关、邀请。 */
function Lan() {
  const t = useT();
  const name = useApp((state) => state.hosts.local.name);
  const enabled = useApp((state) => state.hosts.local.lanStatus?.enabled);
  const relayControl = useApp((state) => state.hosts.local.features.relayControl);
  const relayEnabled = useApp((state) => relayControl && state.hosts.local.relayStatus?.enabled);
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<PairingOfferResult>();

  // 改设置或重新生成都会让旧邀请失效，先清掉。一次只做一件，免得显示改设置之前生成的邀请。
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    setOffer(undefined);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }
  const toggle = (next: boolean) => run(() => setLanEnabled(next)).catch((error) => toastError(t("network.changeFailed"), errorText(error)));
  const generate = () => run(createPairingOffer).then(setOffer, (error) => toastError(t("host.offerFailed"), errorText(error)));

  return (
    <SettingsGroup title={t("network.access")}>
      <div className={`mb-2 flex min-w-0 items-center gap-2 ${cardClass}`}>
        <HostIcon hostId={LOCAL_HOST} className="text-fg-muted" />
        <span title={name} className="min-w-0 truncate font-medium">{name}</span>
        <LocalMark hostId={LOCAL_HOST} />
        <EditButton hostId={LOCAL_HOST} name={name} className="ml-auto" />
      </div>
      <Toggle label={t("network.allow")} description={t("network.allowDesc")} checked={enabled} disabled={busy} onChange={(next) => void toggle(next)} />
      {relayControl && <RelaySetting busy={busy} save={(change) => run(() => setRelay(change))} />}
      {(enabled || relayEnabled) && <AutostartHint />}
      {(enabled || relayEnabled) && (
        <div className={`mt-2 ${cardClass}`}>
          <p className="text-meta text-fg-muted">{t("network.offerDesc")}</p>
          <Button className="mt-3" disabled={busy} onClick={() => void generate()}><LinkSimpleIcon />{t(offer ? "network.regenerate" : "network.generate")}</Button>
          {offer && <Offer key={offer.link} offer={offer} />}
        </div>
      )}
    </SettingsGroup>
  );
}

function Client({ client }: { client: TrustedClient }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const revoke = async () => {
    setConfirming(false);
    try {
      await revokeTrustedClient(client.clientId);
    } catch (error) {
      toastError(t("network.revokeFailed"), errorText(error));
    }
  };
  return (
    <li aria-label={client.name} className={`flex items-center gap-2 ${cardClass}`}>
      <div className="min-w-0 flex-1">
        <div title={client.name} className="truncate font-medium">{client.name}</div>
        <div className="text-meta text-fg-subtle">{t("network.pairedAt", { date: new Date(client.pairedAt).toLocaleDateString(intlLocale()) })}</div>
      </div>
      <Button size="sm" aria-label={t("network.revokeOf", { name: client.name })} onClick={() => setConfirming(true)}>{t("network.revoke")}</Button>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogPopup title={t("network.revokeTitle", { name: client.name })} description={t("network.revokeDesc")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" onClick={() => void revoke()}>{t("network.revoke")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </li>
  );
}

/** 一台来源电脑向本机交办的权限，可以关闭、调低，或按项目再调低。 */
function Source({ peer, grant, onChange }: { peer: PeerTarget; grant: PeerGrant; onChange(grant: PeerGrant): void }) {
  const t = useT();
  const projects = useApp((state) => state.hosts.local.projects).filter((project) => !isScratch(project));
  const change = (update: Parameters<typeof setPeerGrant>[1]) => {
    setPeerGrant(peer.peerId, update).then(onChange, error => toastError(t("peer.changeFailed"), errorText(error)));
  };
  const override = (projectId: string, access: PeerAccess | "") => change(({ projectOverrides }) => {
    const others = projectOverrides.filter((item) => item.projectId !== projectId);
    return { projectOverrides: access ? [...others, { projectId, access }] : others };
  });
  return (
    <li aria-label={peer.name} className={cardClass}>
      <Toggle label={t("peer.inbound", { name: peer.name })} checked={grant.enabled} onChange={(enabled) => change(() => ({ enabled }))} />
      {grant.enabled && (
        <div className="mt-1">
          <div role="radiogroup" aria-label={t("peer.levelGroup")} className="flex flex-col gap-1">
            {(["full", "collaborate", "read-only"] as const).map((access) => (
              <label key={access} className="flex items-start gap-2 text-meta">
                <input
                  type="radio" name={`access-${peer.peerId}`} className="mt-0.5 accent-link"
                  aria-label={accessLabel(access)} checked={grant.access === access} onChange={() => change(() => ({ access }))}
                />
                <span>
                  <span className="text-ui">{accessLabel(access)}</span>
                  <span className="block text-fg-muted">{t(ACCESS_DETAIL[access])}</span>
                </span>
              </label>
            ))}
          </div>
          {grant.access === "full" && (
            <p className="mt-2 flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">
              <ShieldWarningIcon className="mt-px size-icon shrink-0" />{t("peer.risk")}
            </p>
          )}
          {projects.length > 0 && <div className="mt-3 mb-1 text-meta text-fg-muted">{t("peer.byProject")}</div>}
          {projects.map((project) => (
            <label key={project.id} className="flex items-center gap-2 py-0.5 text-meta">
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
              <select
                aria-label={t("peer.projectGrant", { name: project.name })} className={selectClass}
                value={grant.projectOverrides.find((item) => item.projectId === project.id)?.access ?? ""}
                onChange={(event) => override(project.id, event.target.value as PeerAccess | "")}
              >
                <option value="">{t("peer.followMachine")}</option>
                <option value="collaborate">{accessLabel("collaborate")}</option>
                <option value="read-only">{accessLabel("read-only")}</option>
              </select>
            </label>
          ))}
        </div>
      )}
    </li>
  );
}

/** 对方不再信任这台后，用新的邀请重新连上。 */
function PairAgain({ id, name }: { id: string; name: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>{t("network.pairAgain")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup title={t("network.pairAgainTitle", { name })} description={t("network.pairAgainDesc", { name })}>
          <PairLinkForm submitLabel={t("host.pairSubmit")} onSubmit={async (link) => {
            const host = await pairHost(link);
            if (host.id !== id) return t("error.wrongHostDetail", { connected: host.name, expected: name });
            setOpen(false);
          }} />
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** 本机能连接或能交办的一台电脑。只在后台服务里登记过、桌面端没有连接的也列出来，才能关掉。 */
function Target({ id, peer }: { id: string; peer?: PeerTarget }) {
  const t = useT();
  const host = useApp((state) => state.hosts[id]);
  const [outboundError, setOutboundError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const name = host?.name ?? peer?.name ?? id;
  const online = host?.connection.status === "open";
  const outbound = async (enabled: boolean) => {
    setOutboundError("");
    try {
      await setPeerEnabled(id, enabled);
    } catch (error) {
      setOutboundError(errorCode(error) === "NotFound" ? t("peer.notPairedBack") : errorText(error));
    }
  };
  const forget = () => {
    setConfirming(false);
    forgetPeer(id).catch((error) => toastError(t("host.removeFailed"), errorText(error)));
  };
  // 对方撤销信任时上面已经写明原因和“重新配对”，不再重复交办那边的报错。
  const problem = outboundError || (peer?.outboundEnabled && !host?.connection.revoked ? peerProblem(peer) : undefined);
  return (
    <li aria-label={name} className={cardClass}>
      <div className="flex min-w-0 items-center gap-2">
        <HostIcon hostId={id} className="text-fg-muted" />
        <span title={name} className="min-w-0 truncate font-medium">{name}</span>
        <Pill className={online ? "text-status-success" : undefined}>{t(online ? "peer.state.online" : host ? "peer.state.offline" : "network.notConnected")}</Pill>
        {host?.route && <span className="shrink-0 text-meta text-fg-subtle">{t(`host.via.${host.route}`)}</span>}
        <span className="ml-auto" />
        {host?.connection.revoked && <PairAgain id={id} name={name} />}
        {host && <EditButton hostId={id} name={name} />}
        <Button size="sm" aria-label={t("host.removeTitle", { name })} onClick={() => host ? useShell.setState({ removingHost: id }) : setConfirming(true)}>{t("network.remove")}</Button>
      </div>
      {!online && host?.connection.detail && <p className="mt-1 text-meta text-fg-muted">{host.connection.detail}</p>}
      {host?.peerNeedsUpgrade && <p className="mt-1 text-meta text-fg-muted">{t("host.peerUpgradeDetail")}</p>}
      {peer && (
        <div className="mt-1">
          <Toggle label={t("peer.outbound")} description={t("peer.outboundDesc")} checked={peer.outboundEnabled} onChange={(enabled) => void outbound(enabled)} />
          {problem && <p role="alert" className="text-meta text-status-error">{problem}</p>}
        </div>
      )}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogPopup title={t("host.removeTitle", { name })} description={t("network.forgetDesc")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" onClick={forget}>{t("host.remove")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </li>
  );
}

const Empty = ({ children }: { children: string }) => <p className="text-meta text-fg-subtle">{children}</p>;

function Local() {
  const t = useT();
  const clients = useApp((state) => state.hosts.local.trustedClients);
  const peers = useApp((state) => state.hosts.local.peers);
  const remotes = useApp(useShallow((state) => Object.keys(state.hosts).filter((id) => id !== LOCAL_HOST)));
  // null 表示这台电脑没有向本机配对过，不是来源。
  const [grants, setGrants] = useState<Record<string, PeerGrant | null>>({});

  // 有电脑配对或授权变化时，后台服务会推送登记变化，随之重新读取。
  useEffect(() => {
    let current = true;
    listTrustedClients().catch((error) => toastError(t("network.readClientsFailed"), errorText(error)));
    Promise.all(peers.map(async (peer) => [peer.peerId, await getPeerGrant(peer.peerId)] as const)).then(
      (list) => { if (current) setGrants(Object.fromEntries(list)); },
      (error) => { if (current) toastError(t("peer.readGrantFailed"), errorText(error)); },
    );
    return () => { current = false; };
  }, [peers, t]);

  const sources = peers.flatMap((peer) => {
    const grant = grants[peer.peerId];
    return grant ? [{ peer, grant }] : [];
  });
  const registered = peers.filter((peer) => !remotes.includes(peer.peerId) && (peer.outboundEnabled || grants[peer.peerId] === null));
  const targets = [...remotes, ...registered.map((peer) => peer.peerId)];
  return (
    <div>
      <Lan />
      <SettingsGroup title={t("network.clients")} description={t("network.clientsDesc")}>
        {clients?.length ? <ul className={listClass}>{clients.map((client) => <Client key={client.clientId} client={client} />)}</ul>
          : clients && <Empty>{t("network.noClients")}</Empty>}
      </SettingsGroup>
      {sources.length > 0 && (
        <SettingsGroup title={t("network.sources")} description={t("network.sourcesDesc")}>
          <ul className={listClass}>
            {sources.map(({ peer, grant }) => (
              <Source key={peer.peerId} peer={peer} grant={grant} onChange={(next) => setGrants((all) => ({ ...all, [peer.peerId]: next }))} />
            ))}
          </ul>
        </SettingsGroup>
      )}
      <SettingsGroup
        title={t("network.connected")}
        action={<Button size="sm" onClick={() => useShell.setState({ addingHost: true })}><PlusIcon />{t("host.add")}</Button>}
      >
        {targets.length ? <ul className={listClass}>{targets.map((id) => <Target key={id} id={id} peer={peers.find((peer) => peer.peerId === id)} />)}</ul>
          : <Empty>{t("network.noConnected")}</Empty>}
      </SettingsGroup>
    </div>
  );
}

export function ComputersPanel() {
  const t = useT();
  const open = useApp((state) => state.hosts.local.connection.status === "open");
  return open ? <Local /> : <p className="text-meta text-fg-muted">{t("peer.needsConnection")}</p>;
}
