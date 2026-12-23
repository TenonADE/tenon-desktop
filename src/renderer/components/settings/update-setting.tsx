import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { useApp } from "@/state/store";
import { LOCAL_HOST, type UpdateRequest, type UpdateState } from "../../../shared/bridge";
import { channels, parseVersion, type UpdateChannel } from "../../../shared/version";
import { SettingsGroup, selectClass } from "./group";

export function UpdateSetting() {
  const t = useT();
  const hosts = useApp(state => state.hosts);
  const peers = Object.values(hosts).filter(host => host.id !== LOCAL_HOST);
  const [percent, setPercent] = useState<number>();
  const [state, setState] = useState<UpdateState>();
  const [busy, setBusy] = useState<UpdateRequest["action"]>();
  useEffect(() => { void window.tenon?.updates({ action: "get" }).then(setState); }, []);
  if (!state) return null;

  async function run(request: UpdateRequest) {
    setBusy(request.action);
    try {
      setState(await window.tenon!.updates(request, request.action === "app" ? setPercent : undefined));
    } finally {
      setPercent(undefined);
      setBusy(undefined);
    }
  }
  const { channel, latest, newer, current, targets, message, error } = state;
  function label(version: string, installed = false) {
    const parsed = parseVersion(version);
    if (!parsed) return version;
    const level = installed && !parsed.digest ? t("update.dev") : t(`update.${parsed.channel}`);
    return [parsed.base, level, parsed.number].filter(Boolean).join(" ");
  }
  const status = percent !== undefined ? t("update.progress", { percent })
    : busy === "check" || busy === "status" ? t("update.checking")
      : busy === "channel" ? undefined : busy ? t("update.running") : error || message;
  return (
    <SettingsGroup
      title={t("update.title")}
      description={<span title={current}>{t("update.current", { version: label(current, true) })}</span>}
      action={<Button disabled={!!busy} onClick={() => void run({ action: "check" })}>{t("update.check")}</Button>}
    >
      <div className="mb-3 flex items-start gap-4">
        <div className="flex-1 text-xs">
          <label htmlFor="update-channel">{t("update.channel")}</label>
          <p className="mt-1 text-fg-muted">{t("update.noDowngrade")}</p>
        </div>
        <select
          id="update-channel" className={selectClass} value={channel} disabled={!!busy}
          onChange={event => void run({ action: "channel", channel: event.target.value as UpdateChannel })}
        >
          {channels.map(value => <option key={value} value={value}>{t(`update.${value}`)}</option>)}
        </select>
      </div>
      {latest && (
        <div className="mb-3 flex items-center justify-between gap-2 text-xs">
          <span title={latest}>{t("update.latest", { version: label(latest) })}</span>
          {newer ? <Button disabled={!!busy} onClick={() => void run({ action: "app", version: latest })}>{t("update.apply")}</Button> : t("update.upToDate")}
        </div>
      )}
      {peers.length > 0 && <p className="text-xs text-fg-muted">{t("update.remote")}</p>}
      {peers.map(host => {
        const id = host.id;
        const target = targets[id] ?? "";
        return (
          <div key={id} className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <span className="truncate">{host.name}</span>
              <input
                className={selectClass + " flex-1"} placeholder="user@host" value={target} disabled={!!busy}
                onChange={event => setState({ ...state, targets: { ...targets, [id]: event.target.value } })}
                onBlur={() => void window.tenon!.updates({ action: "save", id, target: target.trim() })}
              />
            </label>
            <Button size="sm" disabled={!!busy || !target.trim()} onClick={() => void run({ action: "status", id, target: target.trim() })}>{t("update.status")}</Button>
            {latest && <Button size="sm" disabled={!!busy || !target.trim()} onClick={() => void run({ action: "daemon", id, target: target.trim(), version: latest })}>{t("update.apply")}</Button>}
          </div>
        );
      })}
      <p role="status" className="selectable mt-2 text-xs text-fg-muted">{status}</p>
    </SettingsGroup>
  );
}
