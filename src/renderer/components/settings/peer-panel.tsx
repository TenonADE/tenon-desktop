// 跨机委派的配对与授权。只管理本机 daemon：配对目标机、开启向它委派（出站），
// 以及作为目标机时给来源机器的授权（入站）。两个方向都默认关闭，只在用户点击时修改。
import type { PeerAccess, PeerGrant, PeerTarget, Project } from "@tenonade/protocol";
import { Check, Copy, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { PairLinkForm } from "@/components/pair-link-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { accessLabel, peerProblem, peerStateLabel } from "@/lib/peers";
import { errorCode, errorText, forgetPeer, getPeerGrant, pairPeer, setPeerEnabled, setPeerGrant } from "@/state/actions";
import { isScratch, useApp } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";

const ACCESS_DETAIL = {
  "read-only": "peer.detailReadOnly",
  collaborate: "peer.detailCollaborate",
  full: "peer.detailFull",
} as const satisfies Record<PeerAccess, MessageKey>;

const STATE_TONE: Partial<Record<PeerTarget["state"], string>> = {
  online: "text-status-success",
  offline: "text-status-error",
  error: "text-status-error",
  connecting: "text-status-running",
};

function CopyText({ label, text }: { label: string; text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code aria-label={label} className="selectable min-w-0 truncate rounded bg-sunken px-1.5 py-0.5 font-mono text-[11px]">{text}</code>
      <Button variant="ghost" size="icon-sm" aria-label={t("peer.copy", { label })} onClick={() => {
        navigator.clipboard.writeText(text).then(() => setCopied(true), () => toastError(t("common.copyFailed")));
      }}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

function ProjectGrants({ grant, projects, onChange }: {
  grant: PeerGrant; projects: Project[]; onChange(projectId: string, access: PeerAccess | undefined): void;
}) {
  const t = useT();
  if (!projects.length) return null;
  return (
    <div className="mt-2">
      <div className="mb-1 text-xs text-fg-muted">{t("peer.byProject")}</div>
      <div className="flex flex-col gap-1">
        {projects.map((project) => {
          const current = grant.projectOverrides.find((item) => item.projectId === project.id)?.access;
          return (
            <label key={project.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
              <select
                aria-label={t("peer.projectGrant", { name: project.name })}
                className="h-6 rounded-md border border-line bg-raised px-1 text-xs"
                value={current ?? ""}
                onChange={(event) => onChange(project.id, (event.target.value || undefined) as PeerAccess | undefined)}
              >
                <option value="">{t("peer.followMachine")}</option>
                <option value="collaborate">{accessLabel("collaborate")}</option>
                <option value="read-only">{accessLabel("read-only")}</option>
              </select>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function PeerRow({ peer }: { peer: PeerTarget }) {
  const t = useT();
  const projects = useApp((state) => state.projects).filter((project) => !isScratch(project));
  // undefined 读取中，null 表示这台机器没有向本机配对过，不是来源。
  const [grant, setGrant] = useState<PeerGrant | null>();
  const [confirm, setConfirm] = useState<"enable" | "forget">();
  const [outboundError, setOutboundError] = useState("");

  // 授权变化也会推送 PeerUpdated，随之重新读取。
  useEffect(() => {
    let active = true;
    getPeerGrant(peer.peerId).then((next) => { if (active) setGrant(next); },
      (error) => { if (active) toastError(t("peer.readGrantFailed"), errorText(error)); });
    return () => { active = false; };
  }, [peer, t]);

  async function outbound(enabled: boolean) {
    setOutboundError("");
    try {
      await setPeerEnabled(peer.peerId, enabled);
    } catch (error) {
      setOutboundError(errorCode(error) === "NotFound"
        ? t("peer.notPairedBack")
        : errorText(error));
    }
  }

  async function change(update: Parameters<typeof setPeerGrant>[1]) {
    try {
      setGrant(await setPeerGrant(peer.peerId, update));
    } catch (error) {
      toastError(t("peer.changeFailed"), errorText(error));
    }
  }

  function override(projectId: string, access: PeerAccess | undefined) {
    if (!grant) return;
    const others = grant.projectOverrides.filter((item) => item.projectId !== projectId);
    void change({ projectOverrides: access ? [...others, { projectId, access }] : others });
  }

  async function forget() {
    try {
      await forgetPeer(peer.peerId);
    } catch (error) {
      toastError(t("peer.forgetFailed"), errorText(error));
    }
  }

  const problem = peer.outboundEnabled ? peerProblem(peer) : undefined;
  return (
    <li aria-label={t("peer.machine", { name: peer.name })} className="rounded-lg border border-line p-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-medium">{peer.name}</span>
        <span className="min-w-0 truncate text-xs text-fg-subtle">{peer.deviceId}</span>
        {peer.outboundEnabled && <Pill className={STATE_TONE[peer.state]}>{peerStateLabel(peer.state)}</Pill>}
        <Button className="ml-auto" size="sm" variant="ghost" onClick={() => setConfirm("forget")}>{t("common.forget")}</Button>
      </div>
      <CopyText label={t("peer.keyOf", { name: peer.name })} text={peer.peerId} />

      <Toggle
        label={t("peer.outbound")}
        description={t("peer.outboundDesc")}
        checked={peer.outboundEnabled}
        onChange={(enabled) => void outbound(enabled)}
      />
      {(problem || outboundError) && (
        <p role="alert" className="ml-6 text-xs text-status-error">{outboundError || problem}</p>
      )}

      {grant && (
        <div className="mt-2 border-t border-line-subtle pt-2">
          <Toggle
            label={t("peer.inbound")}
            description={t(grant.enabled ? "peer.inboundOff" : "peer.inboundOn")}
            checked={grant.enabled}
            onChange={(enabled) => (enabled ? setConfirm("enable") : void change({ enabled: false }))}
          />
          {grant.enabled && (
            <div className="ml-6">
              <div role="radiogroup" aria-label={t("peer.levelGroup")} className="flex flex-col gap-1">
                {(["read-only", "collaborate", "full"] as const).map((access) => (
                  <label key={access} className="flex items-start gap-2 text-xs">
                    <input
                      type="radio" name={`access-${peer.peerId}`} className="mt-0.5 accent-accent"
                      aria-label={accessLabel(access)} checked={grant.access === access}
                      onChange={() => void change({ access })}
                    />
                    <span><span className="text-[13px]">{accessLabel(access)}</span>
                      <span className="block text-fg-muted">{t(ACCESS_DETAIL[access])}</span></span>
                  </label>
                ))}
              </div>
              {grant.access === "full" && (
                <p className="mt-2 flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
                  <ShieldAlert className="mt-px size-3.5 shrink-0" />{t("peer.risk")}
                </p>
              )}
              <ProjectGrants grant={grant} projects={projects} onChange={override} />
            </div>
          )}
        </div>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "enable" && grant ? (
          <DialogPopup
            title={t("peer.confirmTitle", { name: peer.name })}
            description={t("peer.confirmDesc", { access: accessLabel(grant.access), detail: t(ACCESS_DETAIL[grant.access]) })}
          >
            {grant.access === "full" && (
              <p className="mb-3 flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
                <ShieldAlert className="mt-px size-3.5 shrink-0" />{t("peer.risk")}
              </p>
            )}
            <p className="mb-3 text-xs text-fg-muted">{t("peer.limits")}</p>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void change({ enabled: true }); }}>
                {t("peer.allow")}
              </Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup
            title={t("peer.forgetTitle", { name: peer.name })}
            description={t("peer.forgetDesc")}
          >
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void forget(); }}>{t("common.forget")}</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </li>
  );
}

export function PeerPanel() {
  const t = useT();
  const local = useApp((state) => state.host === null);
  const open = useApp((state) => state.connection.status === "open");
  const supported = useApp((state) => state.features.peerBinding);
  const identity = useApp((state) => state.peerIdentity);
  const peers = useApp((state) => state.peers);
  const [paired, setPaired] = useState("");

  if (!local) return <p className="text-xs text-fg-muted">{t("peer.remoteOnly")}</p>;
  if (!open) return <p className="text-xs text-fg-muted">{t("peer.needsConnection")}</p>;
  if (!supported) {
    return <p role="alert" className="text-xs text-status-error">{t("peer.daemonOld")}</p>;
  }

  async function pair(link: string) {
    setPaired("");
    try {
      const peer = await pairPeer(link);
      setPaired(t("peer.paired", { name: peer.name }));
    } catch (error) {
      return errorText(error);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {identity && (
        <div className="text-xs">
          <div className="text-fg-muted">{t("peer.identity", { name: identity.name, device: identity.deviceId })}</div>
          <CopyText label={t("peer.identityKey")} text={identity.peerId} />
        </div>
      )}
      <div>
        <div className="mb-1 text-xs text-fg-muted">
          {t("peer.pairHelp")}
        </div>
        <PairLinkForm label={t("peer.inviteLabel")} placeholder={t("peer.invitePlaceholder")} submitLabel={t("peer.pair")} onSubmit={pair} />
        {paired && <p role="status" className="mt-1 text-xs text-status-success">{paired}</p>}
      </div>
      {peers.length ? (
        <ul aria-label={t("peer.pairedList")} className="flex flex-col gap-2">
          {peers.map((peer) => <PeerRow key={peer.peerId} peer={peer} />)}
        </ul>
      ) : (
        <p className="text-xs text-fg-subtle">{t("peer.none")}</p>
      )}
    </div>
  );
}
