// 更新这台电脑的 App，以及其他电脑的后台服务和 App。进度和结果显示在各自那一行。
import type { UpdateComponent } from "@tenonade/protocol";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/field";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { activeComponent, startUpdate, stopAsking, syncUpdates, type Attempt } from "@/state/peer-updates";
import { LOCAL_HOST, useApp, type HostState } from "@/state/store";
import { loadUpdates, runSshUpdate, runUpdate, setTarget, useUpdates } from "@/state/updates";
import { isWsl, type UpdateState } from "../../../shared/bridge";
import type { MessageKey } from "../../../shared/i18n";
import { channels, newerThan, parseVersion, type UpdateChannel } from "../../../shared/version";
import { SettingsGroup } from "./group";

function useVersionLabel() {
  const t = useT();
  return (version: string, installed = false) => {
    const parsed = parseVersion(version);
    if (!parsed) return version;
    const level = installed && !parsed.digest ? t("update.dev") : t(`update.${parsed.channel}`);
    return [parsed.base, level, parsed.number].filter(Boolean).join(" ");
  };
}

/** 一台电脑：名称在上，下面是能更新的内容。 */
function Computer({ host: { id, name }, children }: { host: HostState; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="border-line-subtle py-3 not-first:border-t">
      <div className="flex min-w-0 items-center gap-2 text-ui">
        <HostIcon hostId={id} />
        <span title={name} className="min-w-0 truncate font-semibold text-fg">{name}</span>
        <LocalMark hostId={id} />
      </div>
      {children}
    </div>
  );
}

/** 一项更新：版本在左，操作在右，进度、结果和报错在下。 */
function Row({ label, info, actions, status, failed, children }: {
  label?: string; info?: ReactNode; actions?: ReactNode; status?: ReactNode; failed?: boolean; children?: ReactNode;
}) {
  return (
    <div role={label && "group"} aria-label={label} className="py-1">
      <div className="flex min-h-row flex-wrap items-center gap-x-4 gap-y-1 text-meta">
        <p className="min-w-0 flex-1 basis-40 text-fg-muted">{label && <span className="mr-2 text-fg-body">{label}</span>}{info}</p>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
      <p role="status" className={`selectable text-meta wrap-anywhere ${failed ? "text-status-error" : "text-fg-muted"}`}>{status}</p>
    </div>
  );
}

function LocalRow({ host, state }: { host: HostState; state: UpdateState }) {
  const t = useT();
  const label = useVersionLabel();
  const { busy, percent } = useUpdates();
  const { current, latest, newer, message, error } = state;
  const service = host.daemon?.version;
  const status = percent !== undefined ? t("update.progress", { percent })
    : busy?.action === "check" ? t("update.checking")
      : busy?.action === "app" ? t("update.running") : error || message;
  return (
    <Computer host={host}>
      <Row
        status={status} failed={!busy && !!error}
        info={<>
          <span title={current}>{t("update.current", { version: label(current, true) })}</span>
          {service && label(service) !== label(current) && <> · <span title={service}>{t("update.service")} {label(service, true)}</span></>}
          {latest && <> · {newer ? <span title={latest}>{t("update.latest", { version: label(latest) })}</span> : t("update.upToDate")}</>}
        </>}
        actions={latest && newer && <Button size="sm" disabled={!!busy} onClick={() => void runUpdate({ action: "app", version: latest })}>{t("update.apply")}</Button>}
      />
    </Computer>
  );
}

// 版本号认不出时不下结论，仍可更新，由对方比较。
const isLatest = (latest: string | undefined, version: string | undefined) =>
  !!latest && !!version && !!parseVersion(version) && !newerThan(latest, version);

/** 当前版本，有新版时写明能更新到哪一版。quiet 时不重复说已是最新。App 的版本号不带摘要，不能据此当成开发版。 */
function Versions({ version, latest, quiet, app = false }: { version: string; latest?: string; quiet?: boolean; app?: boolean }) {
  const t = useT();
  const label = useVersionLabel();
  return (
    <>
      <span title={version}>{t("update.current", { version: label(version, !app) })}</span>
      {latest && (!isLatest(latest, version) ? <> → <span title={latest}>{label(latest)}</span></> : !quiet && " · " + t("update.upToDate"))}
    </>
  );
}

const blockedText = {
  sourceRun: "update.blocked.sourceRun", notInApplications: "update.blocked.notInApplications",
  notWritable: "update.blocked.notWritable", unsupportedPlatform: "update.blocked.unsupportedPlatform",
  updating: "update.remote.other",
} as const satisfies Record<string, MessageKey>;

/** 不认识的原因按不能更新处理。 */
const blockedKey = (reason: string): MessageKey =>
  Object.hasOwn(blockedText, reason) ? blockedText[reason as keyof typeof blockedText] : "update.blocked.other";

/** 重启时断线是正常的，超过一分钟没连上才提醒。 */
function useOverdue(waiting: boolean) {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOverdue(true), 60_000);
    return () => {
      clearTimeout(timer);
      setOverdue(false);
    };
  }, [waiting]);
  return overdue;
}

/** 进行中的一次更新走到哪一步。 */
function progressText(t: ReturnType<typeof useT>, { request: { component }, record }: Attempt, online: boolean, overdue: boolean) {
  if (overdue) return t("update.remote.overdue");
  if (!record) return t(online ? "update.remote.starting" : "update.remote.reconnecting");
  const { phase, downloadedBytes, totalBytes } = record;
  if (phase === "downloading") {
    if (!online) return t("update.remote.reconnecting");
    return totalBytes ? t("update.remote.percent", { percent: Math.min(100, Math.floor((downloadedBytes ?? 0) * 100 / totalBytes)) }) : t("update.remote.downloading");
  }
  return phase === "installing" && online ? t("update.remote.installing") : t(`update.remote.restarting.${component}`);
}

/** 一次更新的结果。没成功但版本已经够新时，之前的失败不用再提。 */
function resultText(t: ReturnType<typeof useT>, { request, record, error, message }: Attempt, version: string | undefined) {
  if (record?.result === "succeeded" || record?.result === "upToDate") return { text: t(`update.result.${record.result}`) };
  if (isLatest(request.targetVersion, version)) return {};
  if (record?.result) {
    const detail = ["rolledBack", "failed"].includes(record.result) && record.message;
    return { text: t(`update.result.${record.result}`) + (detail ? t("update.detail", { message: detail }) : ""), failed: record.result !== "busy" };
  }
  if (error === "missing" || error === "other") return { text: t(`update.remote.${error}`), failed: true };
  return { text: error === "UpdateUnavailable" ? t("update.blocked.other") : t("update.remote.error", { message: message ?? error! }), failed: true };
}

function ComponentRow({ host, component, latest, overdue }: { host: HostState; component: UpdateComponent; latest?: string; overdue: boolean }) {
  const t = useT();
  const { id, connection, updates } = host;
  const online = connection.status === "open";
  const attempt = updates[component];
  const active = activeComponent(updates);
  // 离线后对方可能已换版本，不显示。更新引起的断线很短，照常显示，免得两行跳动。
  const info = online || active ? updates.status?.[component] : undefined;
  const version = info?.version ?? (online && component === "daemon" ? host.daemon?.version : undefined);
  const current = isLatest(latest, version);
  const blocked = !current && info?.blockedReason;
  const { text, failed } = !attempt ? {}
    : component === active ? { text: progressText(t, attempt, online, overdue), failed: false } : resultText(t, attempt, version);
  return (
    <Row
      label={t(component === "daemon" ? "update.service" : "update.app")}
      info={version && <Versions app={component === "app"} version={version} latest={blocked ? undefined : latest} quiet={!!text && !failed} />}
      // 已经说明不能更新的原因时，不再重复那次被拒绝的请求。
      status={blocked && component !== active ? t(blockedKey(blocked)) : text} failed={!blocked && failed}
      actions={latest && info && !current && !blocked && component !== active && (
        <Button size="sm" disabled={!!active} onClick={() => startUpdate(id, component, latest)}>{t("update.apply")}</Button>
      )}
    />
  );
}

/** 对方还不能经连接更新，或离线需要修复时，经 SSH 更新后台服务。 */
function SshRow({ host: { id, daemon, connection }, state: { latest, targets } }: { host: HostState; state: UpdateState }) {
  const t = useT();
  const label = useVersionLabel();
  const [open, setOpen] = useState(false);
  const { running, outcome, error } = useUpdates((updates) => updates.peers[id]) ?? {};
  const target = (targets[id] ?? "").trim();
  const updated = outcome?.state === "success" || outcome?.state === "current";
  const current = isLatest(latest, daemon?.version);
  const status = running ? t("update.running")
    // 重新连上后已是最新，之前没确认的结果就不用再提。
    : current && !updated ? undefined
      : outcome ? t(`update.peer.${outcome.state}`, { target }) + (updated && outcome.version ? " · " + label(outcome.version) : "") : error;

  function update() {
    if (target) void runSshUpdate(id, target, latest!);
    else setOpen(true);
  }
  return (
    <Row
      label={t("update.service")} status={status} failed={!running && !updated && !!status}
      info={daemon ? <Versions version={daemon.version} latest={updated ? undefined : latest} />
        : t(connection.status === "open" ? "update.unknownVersion" : "update.offline")}
      actions={<>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{t("update.connection")}</Button>
        {latest && !current && !updated && <Button size="sm" disabled={running} onClick={update}>{t("update.apply")}</Button>}
      </>}
    >
      {open && (
        <label className="my-2 block text-meta">
          <span className="flex items-center gap-2">
            {t("update.address")}
            <input
              autoFocus className={inputClass + " max-w-72 flex-1"} placeholder="user@host" value={targets[id] ?? ""} disabled={running}
              onChange={(event) => setTarget(id, event.target.value)}
              onBlur={() => void window.tenon!.updates({ action: "save", id, target })}
            />
          </span>
          <span className="mt-1 block text-fg-muted">{t("update.addressHint")}</span>
        </label>
      )}
    </Row>
  );
}

function PeerUpdate({ host, state }: { host: HostState; state: UpdateState }) {
  const t = useT();
  const { id, daemon, features, connection: { status, detail }, updates } = host;
  const online = status === "open";
  const managed = online && features.remoteUpdate;
  const active = activeComponent(updates);
  const overdue = useOverdue(!online && !!active);
  const ssh = useUpdates((all) => all.peers[id]);
  // 打开设置页时重读一次，那台电脑可能已经自己更新过。
  useEffect(() => { if (managed) void syncUpdates(id); }, [id, managed]);
  const inApp = (online ? daemon?.install : updates.install) === "app" || ssh?.outcome?.state === "app";
  // 正常重启的几秒里不出现 SSH，免得以为要自己处理。
  const showSsh = !managed && !inApp && status !== "rejected" && (!active || overdue);
  const rows = status === "rejected" ? [] : (["daemon", "app"] as const).filter((component) => managed || (active && !overdue) ? component === "daemon" || updates.status?.app
    : !online && updates[component] && !(showSsh && component !== active));
  return (
    <Computer host={host}>
      {status === "rejected" ? <Row info={detail} />
        : !managed && inApp && (online || ssh?.outcome) ? <Row info={daemon && <Versions version={daemon.version} />} status={t("update.peer.app")} />
          : !online && !active && !showSsh && <Row info={t("update.offline")} />}
      {rows.map((component) => <ComponentRow key={component} host={host} component={component} latest={state.latest} overdue={overdue} />)}
      {showSsh && <SshRow host={host} state={state} />}
    </Computer>
  );
}

/** 对方有任务在跑时先问用户，默认不打断。几台电脑同时要问时逐个问。 */
function InterruptDialog({ hosts }: { hosts: HostState[] }) {
  const t = useT();
  const later = useRef<HTMLButtonElement>(null);
  const host = hosts.find(({ updates }) => updates.asking);
  const request = host?.updates.asking && host.updates[host.updates.asking]?.request;
  return (
    <Dialog open={!!request} onOpenChange={() => host && stopAsking(host.id)}>
      {host && request && (
        <DialogPopup initialFocus={later} title={t("update.askTitle", { name: host.name })} description={t("update.interrupt")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button ref={later} />}>{t("update.later")}</DialogClose>
            <Button variant="danger" onClick={() => startUpdate(host.id, request.component, request.targetVersion, true)}>{t("update.now")}</Button>
          </div>
        </DialogPopup>
      )}
    </Dialog>
  );
}

export function UpdateSetting() {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const { state, busy } = useUpdates();
  useEffect(() => { void loadUpdates(); }, []);
  if (!state) return null;
  // 换通道会清掉上次的结果，在重新查询前说明怎么看这个通道的版本。
  const unchecked = !busy && !state.latest && !state.message && !state.error;
  const others = Object.values(hosts).filter((host) => host.id !== LOCAL_HOST && !isWsl(host.id));
  return (
    <SettingsGroup
      title={t("update.title")}
      action={<Button size="sm" variant="raised" disabled={!!busy} onClick={() => void runUpdate({ action: "check" })}>{t("update.check")}</Button>}
    >
      <div className="flex items-start gap-4 py-3">
        <div className="flex-1 text-ui">
          <div className="text-fg">{t("update.channel")}</div>
          <p className="text-meta text-fg-muted">{t("update.noDowngrade")}</p>
          <p role="status" className="text-meta text-fg">{unchecked && t("update.unchecked", { channel: t(`update.${state.channel}`) })}</p>
        </div>
        <Select
          id="update-channel"
          label={t("update.channel")}
          value={state.channel}
          disabled={!!busy}
          options={channels.map((value) => ({ value, label: t(`update.${value}`) }))}
          onChange={(channel) => void runUpdate({ action: "channel", channel: channel as UpdateChannel })}
        />
      </div>
      <div className="border-t border-line-subtle pt-3">
        <h5 className="text-meta font-medium text-fg-muted">{t("update.local")}</h5>
        <div><LocalRow host={hosts.local} state={state} /></div>
      </div>
      {others.length > 0 && (
        <div className="border-t border-line-subtle pt-3">
          <h5 className="text-meta font-medium text-fg-muted">{t("update.others")}</h5>
          {others.some(({ features }) => features.remoteUpdate) && <p className="mt-1 text-meta text-fg-muted">{t("update.remoteHint")}</p>}
          <div>{others.map((host) => <PeerUpdate key={host.id} host={host} state={state} />)}</div>
          <InterruptDialog hosts={others} />
        </div>
      )}
    </SettingsGroup>
  );
}
