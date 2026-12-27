// 电脑与连接：固定管本机。本机接入（名称、局域网、Relay、配对邀请）、合并后的电脑列表与单台电脑详情页、能访问本机的设备。
import { DEFAULT_RELAY_URL } from "@tenonade/protocol/connection";
import type { PairingOfferResult, PeerAccess, PeerGrant, PeerTarget, TrustedClient } from "@tenonade/protocol";
import { CheckIcon, CopyIcon, LinkSimpleIcon, PlusIcon, ShieldWarningIcon } from "@phosphor-icons/react";
import { memo, useEffect, useState } from "react";
import { encode } from "uqr";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { intlLocale, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { accessLabel, peerProblem } from "@/lib/peers";
import {
  createPairingOffer, errorCode, errorText, forgetPeer, getPeerGrant, listTrustedClients, pairHost, revokeTrustedClient, setLanEnabled, setPeerEnabled, setPeerGrant, setRelay,
} from "@/state/actions";
import { useShell } from "@/state/shell";
import { isScratch, LOCAL_HOST, useApp } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { PairLinkForm } from "../pair-link-form";
import { AutostartHint } from "./background-setting";
import { DirectAssistSetting } from "./direct-assist-setting";
import { SettingsDetailHeader, SettingsGroup, SettingsNavRow, SettingsRow } from "./group";
import { RelaySetting } from "./relay-setting";
import { TailscaleSetting } from "./tailscale-setting";

const ACCESS_DETAIL = {
  "read-only": "peer.detailReadOnly",
  collaborate: "peer.detailCollaborate",
  full: "peer.detailFull",
} as const satisfies Record<PeerAccess, MessageKey>;

const FOLLOW_MACHINE = "__follow__";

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
      <p className="text-meta text-fg-muted">{t("network.bothWays")}</p>
      <p className="text-meta text-fg-muted">{t(`host.route.${route}`)}</p>
      {relay && <p className="text-meta text-fg-muted">{t("host.relayUpgrade")}</p>}
      <QrCode text={offer.link} label={t("host.qrLabel")} />
      <textarea
        readOnly spellCheck={false} aria-label={t("host.offerLabel")} value={offer.link} rows={3}
        className="selectable resize-none rounded-md bg-field p-2 font-mono text-code break-all outline-none focus:inset-ring-2 focus:inset-ring-focus"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-meta text-fg-muted tabular-nums">
          {t("host.expiresIn", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
        </span>
        <Button size="sm" variant="primary" onClick={() => void copy()}>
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

/** 管理本机邀请和外出连接。切换接入方式时同时作废旧邀请。 */
function LocalAccess() {
  const t = useT();
  const name = useApp((state) => state.hosts.local.name);
  const enabled = useApp((state) => state.hosts.local.lanStatus?.enabled);
  const directAssist = useApp((state) => state.hosts.local.features.directAssist);
  const relayControl = useApp((state) => state.hosts.local.features.relayControl);
  const relayEnabled = useApp((state) => relayControl && state.hosts.local.relayStatus?.enabled);
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<{ ticket: PairingOfferResult; before: TrustedClient[] }>();
  const [consumed, setConsumed] = useState(false);
  const newRelay = useApp(state => state.hosts.local.features.relayService && !state.hosts.local.relayStatus?.url);
  const firstAccess = enabled === false && (!relayControl || relayEnabled === false);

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
      if (clients?.some(client => !offer.before.some(old => old.clientId === client.clientId && old.pairedAt === client.pairedAt))) {
        setOffer(undefined);
        setConsumed(true);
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

  // 改设置或重新生成都会让旧邀请失效，先清掉。一次只做一件，免得显示改设置之前生成的邀请。
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    setConsumed(false);
    setOffer(undefined);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }
  const toggle = (next: boolean) => run(() => setLanEnabled(next)).catch((error) => toastError(t("network.changeFailed"), errorText(error)));
  const generate = () => run(async () => {
    if (firstAccess) {
      if (relayControl && newRelay) await setRelay({ enabled: true, url: DEFAULT_RELAY_URL, full: false });
      await setLanEnabled(true);
    }
    const before = await listTrustedClients();
    return { before, ticket: await createPairingOffer() };
  }).then(setOffer, (error) => toastError(t("host.offerFailed"), errorText(error)));

  return (
    <>
      <SettingsGroup title={t("network.access")}>
        <div className="flex min-h-row-tall min-w-0 items-center gap-2 py-3">
          <HostIcon hostId={LOCAL_HOST} className="text-fg-muted" />
          <span title={name} className="min-w-0 truncate font-semibold text-fg">{name}</span>
          <LocalMark hostId={LOCAL_HOST} />
          <EditButton hostId={LOCAL_HOST} name={name} className="ml-auto" />
        </div>
        <Toggle
          label={t("network.allow")}
          description={t(directAssist ? "network.accessHint" : "network.allowDesc")}
          checked={enabled}
          disabled={busy}
          className="border-t border-line-subtle py-3"
          onChange={(next) => void toggle(next)}
        />
        {(enabled || relayEnabled) && <AutostartHint />}
        {(firstAccess || enabled || relayEnabled) && (
          <div className="border-t border-line-subtle py-3">
            <div className="flex flex-wrap items-start gap-3">
              <p className="min-w-0 flex-1 basis-56 text-meta text-fg-muted">{t(firstAccess ? relayControl && newRelay ? "relay.firstInvite" : "network.openInviteNote" : "network.offerDesc")}</p>
              <Button size="sm" disabled={busy} onClick={() => void generate()}>
                <LinkSimpleIcon />{t(firstAccess ? "network.openInvite" : offer ? "network.regenerate" : "network.generate")}
              </Button>
            </div>
            {consumed && <p role="status" className="mt-2 text-meta text-fg-muted">{t("network.offerConsumed")}</p>}
            {offer && <Offer key={offer.ticket.link} offer={offer.ticket} />}
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("network.away")}>
        <TailscaleSetting />
        {directAssist && <DirectAssistSetting />}
        {relayControl && <RelaySetting busy={busy} save={(change) => run(() => setRelay(change))} />}
      </SettingsGroup>
    </>
  );
}

function ClientRow({ client }: { client: TrustedClient }) {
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
    <li aria-label={client.name} className="flex items-center gap-3 border-line-subtle py-3 not-first:border-t">
      <div className="min-w-0 flex-1">
        <div title={client.name} className="truncate font-medium text-fg">{client.name}</div>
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

/** 列表里每台电脑的状态摘要：仅有来源关系、未连接对端时绝不误标“离线”。 */
function ComputerListRow({
  id,
  peer,
  grant,
  onOpen,
}: {
  id: string;
  peer?: PeerTarget;
  grant?: PeerGrant | null;
  onOpen(): void;
}) {
  const t = useT();
  const host = useApp((state) => state.hosts[id]);
  const name = host?.name ?? peer?.name ?? id;
  const online = host?.connection.status === "open";
  const problem = peer?.outboundEnabled && !host?.connection.revoked ? peerProblem(peer) : undefined;

  let badge: { text: string; tone?: string };
  if (host) {
    if (host.connection.revoked) badge = { text: t("network.revokedBadge"), tone: "text-status-error" };
    else if (online) badge = { text: t("peer.state.online"), tone: "text-status-success" };
    else badge = { text: t("peer.state.offline"), tone: "text-fg-subtle" };
  } else if (grant || peer?.outboundRegistered === false) {
    badge = { text: t("network.sourceOnly"), tone: "text-fg-muted" };
  } else {
    badge = { text: t("network.notConnected"), tone: "text-fg-subtle" };
  }

  const parts: string[] = [];
  if (host && !online && host.connection.detail) {
    parts.push(host.connection.detail);
  } else {
    if (host?.route) parts.push(t(host.relayTier ? `relay.tier.${host.relayTier}` : `host.via.${host.route}`));
    if (problem) parts.push(problem);
    if (grant) parts.push(grant.enabled ? t("network.sourceAllowed", { access: accessLabel(grant.access) }) : t("network.sourceDenied"));
  }

  return (
    <li aria-label={name} className="border-line-subtle not-first:border-t">
      <SettingsNavRow
        icon={<HostIcon hostId={id} className="text-fg-muted" />}
        title={<span title={name} className="truncate">{name}</span>}
        subtitle={parts.length > 0 ? parts.join(" · ") : undefined}
        value={<span className={cn("text-meta font-medium", badge.tone)}>{badge.text}</span>}
        triggerKey={`computer:${id}`}
        onClick={onOpen}
      />
    </li>
  );
}

/** 单台电脑详情页：清晰区分本机连接它（我 → 它）、它向本机交办（它 → 我）、移除连接。 */
export function ComputerDetail({
  id,
  peer,
  grant,
  onGrantChange,
  onBack,
}: {
  id: string;
  peer?: PeerTarget;
  grant?: PeerGrant | null;
  onGrantChange(next: PeerGrant): void;
  onBack(): void;
}) {
  const t = useT();
  const host = useApp((state) => state.hosts[id]);
  const projects = useApp((state) => state.hosts.local.projects).filter((project) => !isScratch(project));
  const [outboundError, setOutboundError] = useState("");
  const [confirmingForget, setConfirmingForget] = useState(false);

  const name = host?.name ?? peer?.name ?? id;
  const online = host?.connection.status === "open";
  const canOutbound = Boolean(peer) && (peer!.outboundRegistered ?? (Boolean(host) || peer!.outboundEnabled || !grant));
  const problem = outboundError || (peer?.outboundEnabled && !host?.connection.revoked ? peerProblem(peer) : undefined);

  const outbound = async (enabled: boolean) => {
    setOutboundError("");
    try {
      await setPeerEnabled(id, enabled);
    } catch (error) {
      setOutboundError(errorCode(error) === "NotFound" ? t("peer.notPairedBack") : errorText(error));
    }
  };

  const changeGrant = (update: Parameters<typeof setPeerGrant>[1]) => {
    setPeerGrant(id, update).then(onGrantChange, (error) => toastError(t("peer.changeFailed"), errorText(error)));
  };

  const override = (projectId: string, access: PeerAccess | "") => changeGrant(({ projectOverrides }) => {
    const others = projectOverrides.filter((item) => item.projectId !== projectId);
    return { projectOverrides: access ? [...others, { projectId, access }] : others };
  });

  const forget = () => {
    setConfirmingForget(false);
    forgetPeer(id).then(onBack, (error) => toastError(t("host.removeFailed"), errorText(error)));
  };

  const statusPill = host
    ? <Pill className={online ? "text-status-success" : host.connection.revoked ? "text-status-error" : undefined}>
      {t(online ? "peer.state.online" : host.connection.revoked ? "network.revokedBadge" : "peer.state.offline")}
    </Pill>
    : <Pill>{t(grant || peer?.outboundRegistered === false ? "network.sourceOnly" : "network.notConnected")}</Pill>;

  return (
    <div>
      <SettingsDetailHeader backLabel={t("pages.settings.computers")} onBack={onBack} />
      <SettingsGroup bodyClassName="p-4">
        <div className="flex min-w-0 items-center gap-3">
          <HostIcon hostId={id} className="size-6 shrink-0 text-fg-muted" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 title={name} className="truncate text-title font-semibold text-fg">{name}</h4>
              {statusPill}
              {host?.route && <span className="text-meta text-fg-subtle">{t(host.relayTier ? `relay.tier.${host.relayTier}` : `host.via.${host.route}`)}</span>}
            </div>
          </div>
          {host?.connection.revoked && <PairAgain id={id} name={name} />}
        </div>
      </SettingsGroup>

      {/* 1. 本机连接它（我 → 它） */}
      <SettingsGroup title={t("network.relationOutbound")}>
        {host ? (
          <>
            <SettingsRow label={t("network.connectionStatus")} hint={(!online && host.connection.detail) || (host.peerNeedsUpgrade ? t("host.peerUpgradeDetail") : undefined)}>
              <div className="flex items-center gap-2">
                {host.route && <span className="text-meta text-fg-subtle">{t(host.relayTier ? `relay.tier.${host.relayTier}` : `host.via.${host.route}`)}</span>}
                <span className={cn("text-meta font-medium", online ? "text-status-success" : host.connection.revoked ? "text-status-error" : "text-fg-muted")}>
                  {t(online ? "peer.state.online" : host.connection.revoked ? "network.revokedBadge" : "peer.state.offline")}
                </span>
              </div>
            </SettingsRow>
            <SettingsRow label={t("network.cardLabel")}>
              <EditButton hostId={id} name={name} />
            </SettingsRow>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3 py-3">
            <p className="min-w-0 flex-1 basis-56 text-meta text-fg-muted">{t("network.notConnectedDetail")}</p>
            {!canOutbound && (
              <Button size="sm" onClick={() => useShell.setState({ addingHost: true })}>
                <PlusIcon />{t("host.add")}
              </Button>
            )}
          </div>
        )}
        {canOutbound && peer && (
          <div className="border-t border-line-subtle">
            <Toggle label={t("peer.outbound")} description={t("peer.outboundDesc")} checked={peer.outboundEnabled} className="py-3" onChange={(enabled) => void outbound(enabled)} />
            {problem && <p role="alert" className="pb-3 text-meta text-status-error">{problem}</p>}
          </div>
        )}
      </SettingsGroup>

      {/* 2. 它向本机交办（它 → 我） */}
      {grant && (
        <SettingsGroup title={t("network.relationInbound")} description={t("network.sourcesDesc")}>
          <Toggle label={t("peer.inbound", { name })} checked={grant.enabled} className="py-3" onChange={(enabled) => changeGrant(() => ({ enabled }))} />
          {grant.enabled && (
            <div className="border-t border-line-subtle py-3">
              <div role="radiogroup" aria-label={t("peer.levelGroup")} className="flex flex-col gap-2">
                {(["full", "collaborate", "read-only"] as const).map((access) => (
                  <label key={access} className="flex items-start gap-2 text-meta">
                    <input
                      type="radio" name={`access-${id}`} className="mt-1 accent-link"
                      aria-label={accessLabel(access)} checked={grant.access === access} onChange={() => changeGrant(() => ({ access }))}
                    />
                    <span>
                      <span className="text-ui text-fg">{accessLabel(access)}</span>
                      <span className="block text-fg-muted">{t(ACCESS_DETAIL[access])}</span>
                    </span>
                  </label>
                ))}
              </div>
              {grant.access === "full" && (
                <p className="mt-3 flex items-start gap-2 rounded-md bg-status-waiting-surface p-3 text-meta text-status-waiting">
                  <ShieldWarningIcon className="mt-px size-icon shrink-0" />{t("peer.risk")}
                </p>
              )}
              {projects.length > 0 && (
                <div className="mt-4 border-t border-line-subtle pt-3">
                  <div className="mb-2 text-meta font-medium text-fg-muted">{t("peer.byProject")}</div>
                  <div className="flex flex-col gap-2">
                    {projects.map((project) => {
                      const current = grant.projectOverrides.find((item) => item.projectId === project.id)?.access ?? "";
                      return (
                        <div key={project.id} className="flex items-center gap-3 text-meta">
                          <span className="min-w-0 flex-1 truncate text-ui text-fg">{project.name}</span>
                          <Select
                            label={t("peer.projectGrant", { name: project.name })}
                            value={current || FOLLOW_MACHINE}
                            options={[
                              { value: FOLLOW_MACHINE, label: t("peer.followMachine") },
                              { value: "collaborate", label: accessLabel("collaborate") },
                              { value: "read-only", label: accessLabel("read-only") },
                            ]}
                            onChange={(next) => override(project.id, next === FOLLOW_MACHINE ? "" : next as PeerAccess)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </SettingsGroup>
      )}

      {/* 3. 移除连接：仅本机连接过或登记了出站交办时显示。 */}
      {(host || canOutbound) && (
        <SettingsGroup title={t("network.relationRemove")}>
          <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-56 text-meta text-fg-muted">
              <p>{t(host ? "host.removeDesc" : "network.forgetDesc")}</p>
              {host && grant && <p className="mt-1">{t("network.removeKeepsInbound")}</p>}
            </div>
            <Button
              size="sm"
              aria-label={t("host.removeTitle", { name })}
              onClick={() => host ? useShell.setState({ removingHost: id }) : setConfirmingForget(true)}
            >
              {t("network.remove")}
            </Button>
          </div>
          <Dialog open={confirmingForget} onOpenChange={setConfirmingForget}>
            <DialogPopup title={t("host.removeTitle", { name })} description={t("network.forgetDesc")}>
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
                <Button variant="danger" onClick={forget}>{t("host.remove")}</Button>
              </div>
            </DialogPopup>
          </Dialog>
        </SettingsGroup>
      )}
    </div>
  );
}

function Local({ detailId, onOpenDetail, onCloseDetail }: {
  detailId?: string;
  onOpenDetail?(id: string): void;
  onCloseDetail?(): void;
}) {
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

  const allIds = [...remotes, ...peers.map((peer) => peer.peerId).filter((id) => !remotes.includes(id))];
  const detailExists = !!detailId && allIds.includes(detailId);

  // 正在查看的电脑被移除或忘记后，自动退回一级列表。
  useEffect(() => {
    if (detailId && !detailExists) onCloseDetail?.();
  }, [detailId, detailExists, onCloseDetail]);

  if (detailId && detailExists) {
    return (
      <ComputerDetail
        key={detailId}
        id={detailId}
        peer={peers.find((peer) => peer.peerId === detailId)}
        grant={grants[detailId]}
        onGrantChange={(next) => setGrants((all) => ({ ...all, [detailId]: next }))}
        onBack={() => onCloseDetail?.()}
      />
    );
  }

  return (
    <div>
      <LocalAccess />
      <SettingsGroup
        title={t("network.connected")}
        flush
        action={<Button size="sm" variant="raised" onClick={() => useShell.setState({ addingHost: true })}><PlusIcon />{t("host.add")}</Button>}
      >
        {allIds.length > 0 ? (
          <ul aria-label={t("network.connected")}>
            {allIds.map((id) => (
              <ComputerListRow
                key={id}
                id={id}
                peer={peers.find((peer) => peer.peerId === id)}
                grant={grants[id]}
                onOpen={() => onOpenDetail?.(id)}
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-meta text-fg-subtle">{t("network.noConnected")}</p>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("network.clients")} description={t("network.clientsDesc")}>
        {clients?.length ? (
          <ul aria-label={t("network.clients")}>
            {clients.map((client) => <ClientRow key={client.clientId} client={client} />)}
          </ul>
        ) : clients && (
          <p className="py-3 text-meta text-fg-subtle">{t("network.noClients")}</p>
        )}
      </SettingsGroup>
    </div>
  );
}

export function ComputersPanel({
  detailId,
  onOpenDetail,
  onCloseDetail,
}: {
  detailId?: string;
  onOpenDetail?(id: string): void;
  onCloseDetail?(): void;
} = {}) {
  const t = useT();
  const open = useApp((state) => state.hosts.local.connection.status === "open");
  return open ? <Local detailId={detailId} onOpenDetail={onOpenDetail} onCloseDetail={onCloseDetail} /> : <p className="text-meta text-fg-muted">{t("peer.needsConnection")}</p>;
}
