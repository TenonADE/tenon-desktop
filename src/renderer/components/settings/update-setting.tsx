import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { hostName, useApp } from "@/state/store";
import { LOCAL_HOST, type UpdateRequest, type UpdateState } from "../../../shared/bridge";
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
  const { latest, newer, current, targets, message, error } = state;
  const status = percent !== undefined ? t("update.progress", { percent })
    : busy === "check" || busy === "status" ? t("update.checking")
      : busy ? t("update.running") : error || message;
  return (
    <SettingsGroup
      title={t("update.title")} description={t("update.current", { version: current })}
      action={<Button disabled={!!busy} onClick={() => void run({ action: "check" })}>{t("update.check")}</Button>}
    >
      {latest && (
        <div className="mb-3 flex items-center justify-between gap-2 text-xs">
          <span>{t("update.latest", { version: latest })}</span>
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
              <span className="truncate">{hostName(host)}</span>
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
