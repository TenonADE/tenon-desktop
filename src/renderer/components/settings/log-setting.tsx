import type { LogStatus } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { formatSize } from "@/components/attachment";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { desktopLogs } from "@/lib/logging";
import { clientFor } from "@/state/connections";
import { LOCAL_HOST, useApp, type HostState } from "@/state/store";
import { SettingsGroup } from "./group";

type Action = boolean | "clear";

async function manage(id: string, connected: boolean, action?: Action) {
  const statuses: LogStatus[] = [];
  if (connected) {
    statuses.push(await clientFor(id).request(action === "clear" ? { type: "ClearLogs" }
      : action === undefined ? { type: "GetLogStatus" } : { type: "SetTestLogging", enabled: action }));
  }
  // 先等后台服务返回，再清掉桌面端这次请求的记录。
  if (id === LOCAL_HOST && window.tenon) statuses.push(await desktopLogs(action));
  const until = Math.max(0, ...statuses.map(s => s.testExpiresAt ?? 0));
  return { statuses, remaining: until - Date.now() };
}

function LogRow({ host }: { host: HostState }) {
  const t = useT();
  const { id, name } = host;
  const local = id === LOCAL_HOST;
  const online = host.connection.status === "open";
  const old = online || host.connection.status === "rejected";
  const connected = online && host.features.logManagement;
  const [{ statuses, remaining }, setResult] = useState<{ statuses: LogStatus[]; remaining: number }>({ statuses: [], remaining: 0 });
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const available = statuses.length > 0;
  useEffect(() => {
    if (busy || (!connected && !local)) return;
    let active = true;
    const read = () => void manage(id, connected).then(result => {
      if (active) { setResult(result); setFailed(false); }
    }, () => { if (active) setFailed(true); });
    if (!available) read();
    const timer = setInterval(read, remaining > 0 ? Math.min(remaining, 30_000) : 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [id, connected, local, busy, available, remaining]);

  async function change(action: Action) {
    setConfirming(false);
    setBusy(true);
    try {
      setResult(await manage(id, connected, action));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const partial = statuses.some(s => s.testEnabled) && statuses.some(s => !s.testEnabled);
  const stopped = statuses.some(s => s.writeStopped);
  return (
    <div role="group" aria-label={name} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-subtle py-2 last:border-0">
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <HostIcon hostId={id} className="text-fg-muted" />
          <span title={name} className="min-w-0 truncate font-medium">{name}</span>
          <LocalMark hostId={id} />
        </div>
        <div className="text-xs text-fg-muted">
          {available && <span>{formatSize(statuses.reduce((total, s) => total + s.sizeBytes, 0))}{(!local || !connected) && ` · ${t(local ? "logs.desktop" : "logs.daemon")}`}</span>}
          {available && !stopped && <span> · {t("logs.writing")}</span>}
          {!connected && <p>{old ? t("client.upgrade") : t("peer.state.offline")}</p>}
          {stopped && <p className="text-status-error">{t("logs.stopped")}</p>}
          {failed && <p role="alert" className="text-status-error">{t("logs.failed")}</p>}
        </div>
      </div>
      {available && <>
        <div className="min-w-28">
          <Toggle label={t("logs.test")} checked={statuses.some(s => s.testEnabled)} disabled={busy}
            description={remaining > 0 ? t("logs.remaining", { count: Math.ceil(remaining / 60_000) }) : undefined}
            onChange={enabled => void change(enabled)} />
          {partial && <p className="text-xs text-fg-muted">{t("logs.partial")}</p>}
        </div>
        <Button size="sm" disabled={busy} onClick={() => setConfirming(true)}>{t("logs.clear")}</Button>
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogPopup title={t("logs.confirm", { name })} description={t("logs.irreversible")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
              <Button variant="danger" onClick={() => void change("clear")}>{t("logs.clear")}</Button>
            </div>
          </DialogPopup>
        </Dialog>
      </>}
    </div>
  );
}

export function LogSetting() {
  const t = useT();
  const hosts = useApp(state => state.hosts);
  return (
    <SettingsGroup title={t("logs.title")} description={t("logs.description")}>
      {Object.values(hosts).map(host => (
        <LogRow key={host.id + ":" + host.connection.status + ":" + host.features.logManagement} host={host} />
      ))}
    </SettingsGroup>
  );
}
