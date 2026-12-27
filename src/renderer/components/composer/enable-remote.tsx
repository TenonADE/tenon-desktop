import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { peerName, type RuntimeChoice } from "@/lib/remote";
import { setRemoteExecution } from "@/state/actions";
import { capitalize, LOCAL_HOST, useApp } from "@/state/store";

/** 选了其他电脑上还没开启的 Agent：说明开启后的效果，用户点了才开启。 */
export function EnableRemote({ hostId, choice: { peerId, runtime }, className, onEnabled }: {
  hostId: string; choice: RuntimeChoice; className?: string; onEnabled(): void;
}) {
  const t = useT();
  const { name: host, peers, remoteRuntimes } = useApp((state) => state.hosts[hostId]!);
  const [busy, setBusy] = useState(false);
  const title = t("remote.enableTitle", { name: capitalize(runtime.harness), computer: peerName(peerId!, peers, remoteRuntimes) });
  const enable = async () => {
    setBusy(true);
    const done = await setRemoteExecution(hostId, peerId!, runtime.id, true);
    setBusy(false);
    if (done) onEnabled();
  };
  return (
    <div role="group" aria-label={title} className={cn("space-y-2 text-meta text-fg-muted", className)}>
      <p className="text-ui font-medium text-fg">{title}</p>
      <p>{t("remote.effect", { host })}</p>
      {/* 开关只接受项目所在电脑自己的修改。 */}
      {hostId === LOCAL_HOST
        ? <Button size="sm" disabled={busy} onClick={() => void enable()}>{busy && <Spinner />}{t("remote.enable")}</Button>
        : <p>{t("remote.enableElsewhere", { host })}</p>}
    </div>
  );
}
