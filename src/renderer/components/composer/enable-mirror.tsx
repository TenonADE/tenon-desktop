import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { joinList, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { mirrorPlugin } from "@/lib/plugins";
import { peerName } from "@/lib/remote";
import { errorText, loadRemoteRuntimes, startPlugin } from "@/state/actions";
import { canTogglePlugin, hostName, LOCAL_HOST, useApp, type HostState } from "@/state/store";

/** 这台电脑上的镜像插件：已可用、可以从这里启用，或者只能到那台电脑上启用。 */
function mirrorState(host: HostState | undefined): "on" | "off" | "elsewhere" {
  const plugin = host && mirrorPlugin(host.plugins);
  if (plugin?.status === "running" && plugin.peer) return "on";
  return plugin && host.connection.status === "open" && canTogglePlugin(host, plugin) ? "off" : "elsewhere";
}

/** 选了另一台电脑的助手，但有一边没启用镜像插件：说明原因，用户点了才在两边启用。 */
export function EnableMirror({ hostId, peerId, className, onEnabled }: {
  hostId: string; peerId: string; className?: string; onEnabled(): void;
}) {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const [busy, setBusy] = useState(false);
  const source = hosts[hostId]!;
  const target = hosts[peerId === hosts.local.peerIdentity?.peerId ? LOCAL_HOST : peerId];
  const sides = [
    { host: source, name: hostName(source), state: mirrorState(source) },
    { host: target, name: target ? hostName(target) : peerName(peerId, source.peers, source.remoteRuntimes), state: mirrorState(target) },
  ];
  const names = (state: "off" | "elsewhere") => sides.filter((side) => side.state === state).map((side) => side.name);
  const elsewhere = names("elsewhere");
  const off = names("off");

  async function enable() {
    setBusy(true);
    try {
      // 镜像要经跨电脑通道同步，之前单独关掉的也要打开。
      await Promise.all(sides.map(({ host, state }) => host && state === "off" && startPlugin(host.id, mirrorPlugin(host.plugins)!.manifest.id, { peer: true })));
      await loadRemoteRuntimes(hostId);
      onEnabled();
    } catch (error) {
      toastError(t("plugin.enableFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="group" aria-label={t("mirror.title")} className={cn("space-y-2 text-xs text-fg-muted", className)}>
      <p className="text-[13px] font-medium text-fg">{t("mirror.title")}</p>
      <p>{t("mirror.why", { computer: sides[1]!.name })}</p>
      {off.length > 0 && <p>{t("mirror.off", { names: joinList(off) })}</p>}
      {elsewhere.length > 0
        ? <p>{t("mirror.elsewhere", { names: joinList(elsewhere) })}</p>
        : <Button size="sm" disabled={busy} onClick={() => void enable()}>{busy && <Spinner />}{t("mirror.enable")}</Button>}
    </div>
  );
}
