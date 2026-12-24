// 更新这台电脑的 App，以及其他电脑上单独安装的后台服务。每台电脑的进度和结果显示在自己那一行。
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { LOCAL_HOST, useApp, type HostState } from "@/state/store";
import { loadUpdates, runUpdate, setTarget, useUpdates } from "@/state/updates";
import type { UpdateState } from "../../../shared/bridge";
import { channels, newerThan, parseVersion, type UpdateChannel } from "../../../shared/version";
import { SettingsGroup, selectClass } from "./group";

function useVersionLabel() {
  const t = useT();
  return (version: string, installed = false) => {
    const parsed = parseVersion(version);
    if (!parsed) return version;
    const level = installed && !parsed.digest ? t("update.dev") : t(`update.${parsed.channel}`);
    return [parsed.base, level, parsed.number].filter(Boolean).join(" ");
  };
}

/** 一台电脑：名称和版本在左，操作在右，进度、结果和报错在下。 */
function ComputerRow({ host: { id, name }, info, actions, status, failed, children }: {
  host: HostState; info: ReactNode; actions?: ReactNode; status?: ReactNode; failed?: boolean; children?: ReactNode;
}) {
  return (
    <div role="group" aria-label={name} className="border-b border-line-subtle py-2 last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <HostIcon hostId={id} className="text-fg-muted" />
            <span title={name} className="min-w-0 truncate font-medium">{name}</span>
            <LocalMark hostId={id} />
          </div>
          <p className="text-xs text-fg-muted">{info}</p>
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
      <p role="status" className={`selectable text-xs ${failed ? "text-status-error" : "text-fg-muted"}`}>{status}</p>
    </div>
  );
}

function LocalRow({ host, state }: { host: HostState; state: UpdateState }) {
  const t = useT();
  const label = useVersionLabel();
  const { busy, percent } = useUpdates();
  const { current, latest, newer, message, error } = state;
  const status = percent !== undefined ? t("update.progress", { percent })
    : busy?.action === "check" ? t("update.checking")
      : busy?.action === "app" ? t("update.running") : error || message;
  return (
    <ComputerRow
      host={host} status={status} failed={!busy && !!error}
      info={<>
        <span title={current}>{t("update.current", { version: label(current, true) })}</span>
        {latest && <> · {newer ? <span title={latest}>{t("update.latest", { version: label(latest) })}</span> : t("update.upToDate")}</>}
      </>}
      actions={latest && newer && <Button size="sm" disabled={!!busy} onClick={() => void runUpdate({ action: "app", version: latest })}>{t("update.apply")}</Button>}
    />
  );
}

function PeerRow({ host, state: { latest, targets } }: { host: HostState; state: UpdateState }) {
  const t = useT();
  const label = useVersionLabel();
  const { busy, peers } = useUpdates();
  const [open, setOpen] = useState(false);
  const { id, daemon } = host;
  const { outcome, error } = peers[id] ?? {};
  const target = (targets[id] ?? "").trim();
  const running = busy?.action === "daemon" && busy.id === id;
  const inApp = daemon?.install === "app" || outcome?.state === "app";
  const updated = outcome?.state === "success" || outcome?.state === "current";
  // 版本号认不出时不下结论，仍可更新，由对方比较。
  const upToDate = !!latest && !!daemon && !!parseVersion(daemon.version) && !newerThan(latest, daemon.version);
  const status = running ? t("update.running")
    : inApp ? t("update.peer.app")
      // 重新连上后已是最新，之前没确认的结果就不用再提。
      : upToDate && !updated ? undefined
        : outcome ? t(`update.peer.${outcome.state}`, { target }) + (updated && outcome.version ? " · " + label(outcome.version) : "") : error;

  function update() {
    if (target) void runUpdate({ action: "daemon", id, target, version: latest! });
    else setOpen(true);
  }
  return (
    <ComputerRow
      host={host} status={status} failed={!running && !inApp && !updated && !!status}
      info={daemon ? <>
        <span title={daemon.version}>{t("update.current", { version: label(daemon.version, true) })}</span>
        {!inApp && latest && !updated && (upToDate ? " · " + t("update.upToDate") : <> · <span title={latest}>{t("update.latest", { version: label(latest) })}</span></>)}
      </> : t(host.connection.status === "open" ? "update.unknownVersion" : "update.offline")}
      actions={!inApp && <>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{t("update.connection")}</Button>
        {latest && !upToDate && !updated && <Button size="sm" disabled={!!busy} onClick={update}>{t("update.apply")}</Button>}
      </>}
    >
      {open && !inApp && (
        <label className="my-2 block text-xs">
          <span className="flex items-center gap-2">
            {t("update.address")}
            <input
              autoFocus className={selectClass + " max-w-72 flex-1"} placeholder="user@host" value={targets[id] ?? ""} disabled={!!busy}
              onChange={(event) => setTarget(id, event.target.value)}
              onBlur={() => void window.tenon!.updates({ action: "save", id, target })}
            />
          </span>
          <span className="mt-1 block text-fg-muted">{t("update.addressHint")}</span>
        </label>
      )}
    </ComputerRow>
  );
}

export function UpdateSetting() {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const { state, busy } = useUpdates();
  useEffect(() => { void loadUpdates(); }, []);
  if (!state) return null;
  const others = Object.values(hosts).filter((host) => host.id !== LOCAL_HOST);
  return (
    <SettingsGroup
      title={t("update.title")}
      action={<Button disabled={!!busy} onClick={() => void runUpdate({ action: "check" })}>{t("update.check")}</Button>}
    >
      <div className="mb-3 flex items-start gap-4">
        <div className="flex-1 text-xs">
          <label htmlFor="update-channel">{t("update.channel")}</label>
          <p className="mt-1 text-fg-muted">{t("update.noDowngrade")}</p>
        </div>
        <select
          id="update-channel" className={selectClass} value={state.channel} disabled={!!busy}
          onChange={(event) => void runUpdate({ action: "channel", channel: event.target.value as UpdateChannel })}
        >
          {channels.map((value) => <option key={value} value={value}>{t(`update.${value}`)}</option>)}
        </select>
      </div>
      <h5 className="text-xs text-fg-muted">{t("update.local")}</h5>
      <LocalRow host={hosts.local} state={state} />
      {others.length > 0 && (
        <>
          <h5 className="mt-3 text-xs text-fg-muted">{t("update.others")}{!state.latest && " · " + t("update.othersHint")}</h5>
          {others.map((host) => <PeerRow key={host.id} host={host} state={state} />)}
        </>
      )}
    </SettingsGroup>
  );
}
