import type { RemoteComputer } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { errorText } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { LOCAL_HOST, peerHostId, useApp } from "@/state/store";

type Query = { sessionId?: string; mentions?: boolean };

/** 只有 @ 会话需要入站连接，选项目仍查出站目录。 */
export function listComputers(hostId: string, { sessionId, mentions }: Query = {}) {
  const client = clientFor(hostId);
  return client.request({ type: "ListRemoteProjects", ...(sessionId && { sessionId }), ...(mentions && client.features.resourceAccess && { linked: true }) });
}

export function useComputers(hostId: string | undefined, open: boolean, { sessionId, mentions }: Query = {}): RemoteComputer[] | undefined {
  const [result, setResult] = useState<{ scope: string; computers: RemoteComputer[] }>();
  const host = useApp((state) => hostId ? state.hosts[hostId] : undefined);
  const supported = host?.connection.status === "open" && host.features.remoteProjects;
  const scope = JSON.stringify([hostId, sessionId, mentions && host?.features.resourceAccess]);
  // 本机连接的电脑上下线时重读，读到新的之前保留原来的列表。
  const peers = JSON.stringify(host?.peers.map((peer) => [peer.peerId, peer.state]));
  if (result && (!open || !supported || result.scope !== scope)) setResult(undefined);
  useEffect(() => {
    if (!open || !hostId || !supported) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let failed = false;
    const refresh = async () => {
      try {
        const { computers } = await listComputers(hostId, { sessionId, mentions });
        const state = useApp.getState();
        // 登记里的名称可能还没更新，已添加的电脑以它自己的为准。
        if (live) setResult({ scope, computers: computers.map((item) => ({ ...item, name: state.hosts[peerHostId(state, item.peerId)]?.name ?? item.name })) });
        failed = false;
      } catch (error) {
        if (!live) return;
        setResult({ scope, computers: [] });
        if (!failed) toastError(t("error.readPeers"), errorText(error));
        failed = true;
      }
      // PeerUpdated 只在本机可订阅，远端的目录在打开期间串行刷新。
      if (live && hostId !== LOCAL_HOST) timer = setTimeout(refresh, 3000);
    };
    void refresh();
    return () => { live = false; clearTimeout(timer); };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [open, hostId, supported, sessionId, mentions, scope, peers]);
  return supported && result?.scope === scope ? result.computers : undefined;
}
