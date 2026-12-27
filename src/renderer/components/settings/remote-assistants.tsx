// 其他电脑上的 Agent 能不能处理这台电脑上的项目，按电脑和 Agent 逐个开启，默认关闭。
import type { RemoteRuntime } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { peerProblem } from "@/lib/peers";
import { accessProblem, peerName } from "@/lib/remote";
import { isUsable, runtimeDetail } from "@/lib/runtime-status";
import { loadRemoteRuntimes, setRemoteExecution } from "@/state/actions";
import { LOCAL_HOST, peerHostId, useApp, type HostState } from "@/state/store";
import { SettingsGroup } from "./group";
import { runtimeDisplayName } from "./runtime-panel";

export function RemoteAssistants({ host }: { host: HostState }) {
  const t = useT();
  const { id, name, peers, remoteRuntimes, features: { remoteRun } } = host;
  const online = host.connection.status === "open";
  const [busy, setBusy] = useState(false);
  // 目录只含在线的电脑，peers 变了就重新读。
  useEffect(() => {
    if (online && remoteRun) void loadRemoteRuntimes(id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [id, online, remoteRun, peers]);

  const away = peers.filter((peer) => peer.outboundEnabled && peer.state !== "online");
  const supported = remoteRuntimes.filter((item) => item.remoteExecution);
  const computers = [...new Set([...supported, ...away].map((item) => item.peerId))];
  if (!remoteRun || !computers.length) return null;

  const change = async ({ peerId, runtime }: RemoteRuntime, enabled: boolean) => {
    setBusy(true);
    await setRemoteExecution(id, peerId, runtime.id, enabled);
    setBusy(false);
  };
  return (
    <SettingsGroup
      title={t("remote.title")} description={t("remote.effect", { host: name })}
      note={id === LOCAL_HOST ? undefined : t("remote.settingsReadOnly", { host: name })}
    >
      {computers.map((peerId) => {
        const computer = peerName(peerId, peers, remoteRuntimes);
        const peer = away.find((item) => item.peerId === peerId);
        const items = peer ? [] : supported.filter((item) => item.peerId === peerId);
        const hostId = peerHostId(useApp.getState(), peerId);
        return (
          <div key={peerId} role="group" aria-label={computer} className="border-line-subtle py-2 not-first:border-t">
            <div className="flex min-h-row items-center gap-2 text-ui font-semibold text-fg">
              <HostIcon hostId={hostId} className="text-fg-muted" />
              <span className="min-w-0 truncate">{computer}</span>
              <LocalMark hostId={hostId} />
            </div>
            {peer && <p className="pb-2 text-meta text-fg-muted">{peerProblem(peer)}</p>}
            {items.map((item) => {
              const { runtime, access, remoteExecutionEnabled: enabled = false } = item;
              const problem = accessProblem(access);
              return (
                <Toggle
                  key={runtime.id} label={runtimeDisplayName(runtime, items.map((other) => other.runtime))} description={problem ?? (isUsable(runtime) ? undefined : runtimeDetail(runtime))}
                  checked={enabled} disabled={id !== LOCAL_HOST || !online || busy || (!!problem && !enabled)}
                  onChange={(next) => void change(item, next)}
                />
              );
            })}
          </div>
        );
      })}
    </SettingsGroup>
  );
}
