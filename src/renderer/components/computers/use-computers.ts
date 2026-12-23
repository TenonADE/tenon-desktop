import type { RemoteComputer } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { errorText } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { useApp } from "@/state/store";

/** 一台电脑能连到的其他电脑和它们的项目，打开时读取。没读到或不支持时为 undefined。带 sessionId 时还有这个总管已选但不可用的项目。 */
export function useComputers(hostId: string | undefined, open: boolean, sessionId?: string): RemoteComputer[] | undefined {
  const [result, setResult] = useState<{ key: string; computers: RemoteComputer[] }>();
  const host = useApp((state) => hostId ? state.hosts[hostId] : undefined);
  const supported = host?.connection.status === "open" && host.features.remoteProjects;
  // 本机连接的电脑上下线时重读。
  const key = JSON.stringify([hostId, sessionId, host?.peers.map((peer) => [peer.peerId, peer.state])]);
  useEffect(() => {
    if (!open || !hostId || !supported) return;
    let live = true;
    clientFor(hostId).request({ type: "ListRemoteProjects", ...(sessionId && { sessionId }) }).then(
      ({ computers }) => { if (live) setResult({ key, computers }); },
      (error) => { if (live) toastError(t("error.readPeers"), errorText(error)); },
    );
    return () => { live = false; };
  }, [open, hostId, supported, sessionId, key]);
  return supported && result?.key === key ? result.computers : undefined;
}
