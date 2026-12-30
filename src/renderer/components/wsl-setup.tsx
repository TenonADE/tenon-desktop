import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { isWsl } from "../../shared/bridge";
import { useT } from "@/i18n";
import { discoveryOf, runtimeStatusText } from "@/lib/runtime-status";
import { errorText, removeHost } from "@/state/actions";
import { agentName, recheckAgents } from "@/state/agent-setup";
import { useApp } from "@/state/store";
import { HarnessMark } from "./harness-mark";
import { Button } from "./ui/button";
import { Dialog, DialogPopup } from "./ui/dialog";
import { Spinner } from "./ui/spinner";
import { toastError, toastManager } from "./ui/toast";

export function WslSetup() {
  const t = useT();
  const [distros, setDistros] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = useApp(useShallow(state => Object.keys(state.hosts).filter(isWsl)));
  const list = async () => {
    setBusy(true);
    setError("");
    try { setDistros(await window.tenon!.listWsl()); }
    catch { setError(t("wsl.unavailable")); }
    finally { setBusy(false); }
  };
  const select = async (name: string) => {
    setBusy(true);
    setError("");
    try {
      const result = await window.tenon!.connectWsl(name);
      if (result.ok) {
        setDistros(undefined);
        if (result.warning) toastManager.add({ title: result.warning });
      } else setError(result.error);
    } catch { setError(t("wsl.failed")); }
    finally { setBusy(false); }
  };
  return (
    <div className="border-line-subtle py-3 not-first:border-t">
      <div className="flex items-center justify-between gap-3">
        <span className="text-ui font-medium">{t("wsl.title")}</span>
        <Button size="sm" disabled={busy} onClick={() => void list()}>{busy && <Spinner />}{t("wsl.choose")}</Button>
      </div>
      {ids.map(id => <WslAgents key={id} id={id} />)}
      {distros === undefined && error && <p role="alert" className="mt-2 text-meta text-status-error">{error}</p>}
      <Dialog open={distros !== undefined} onOpenChange={open => { if (!open && !busy) { setDistros(undefined); setError(""); } }}>
        <DialogPopup title={t("wsl.choose")} description={t("wsl.intro")}>
          {distros?.map(name => (
            <div key={name} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate text-ui">{name}</span>
              <Button size="sm" disabled={busy} onClick={() => void select(name)}>{t(busy ? "wsl.working" : "wsl.install")}</Button>
            </div>
          ))}
          {distros?.length === 0 && <p className="text-meta text-fg-muted">{t("wsl.unavailable")}</p>}
          {error && <p role="alert" className="mt-2 text-meta text-status-error">{error}</p>}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

export function WslAgents({ id }: { id: string }) {
  const t = useT();
  const host = useApp(state => state.hosts[id]);
  const online = host?.connection.status === "open";
  useEffect(() => {
    if (!online) return;
    const refresh = () => void recheckAgents(id, true);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [id, online]);
  if (!host) return null;
  return (
    <div className="mt-3 border-t border-line-subtle pt-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-ui font-semibold">{host.name}</span>
        {online && <Button size="sm" variant="ghost" onClick={() => void recheckAgents(id)}>{t("runtime.reprobe")}</Button>}
        <Button size="sm" variant="ghost" onClick={() => void removeHost(id).catch(err => toastError(t("host.removeFailed"), errorText(err)))}>
          {t("wsl.disconnect")}
        </Button>
      </div>
      <p className="my-1 text-meta text-fg-muted">{online ? t("wsl.hint") : host.connection.detail || t("wsl.working")}</p>
      {online && host.runtimes.map(runtime => {
        const { harness } = runtime;
        if (harness !== "codex" && harness !== "claude") return null;
        const status = discoveryOf(runtime);
        const action = status === "not-installed" ? "install" : status === "not-logged-in" ? "login" : undefined;
        return (
          <div key={runtime.id} className="flex items-center gap-2 py-2">
            <span className="size-6 shrink-0"><HarnessMark name={harness} /></span>
            <span className="text-ui">{agentName(harness)}</span>
            <span className="min-w-0 flex-1 text-meta text-fg-muted">{runtimeStatusText(runtime)}</span>
            {action && <Button size="sm" onClick={() => void window.tenon!.wslAgent(id, harness, action)
              .catch(err => toastError(t(action === "login" ? "setup.signInFailed" : "setup.installFailed"), errorText(err)))}>
              {t(action === "login" ? "setup.signIn" : "common.install")}
            </Button>}
          </div>
        );
      })}
    </div>
  );
}
