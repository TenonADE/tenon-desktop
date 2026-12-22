import { Laptop } from "lucide-react";
import { Pill } from "@/components/ui/pill";
import { peerName } from "@/lib/remote";
import { currentPeer } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { useT } from "@/i18n";

/** 会话标题旁：agent 在其他电脑上用镜像运行时标出那台电脑。会话和历史仍在当前主机。 */
export function MirrorPill({ sessionId }: { sessionId: string }) {
  const t = useT();
  const where = useApp((state) => {
    const slice = state.sessions[sessionId];
    const peer = slice && currentPeer(slice);
    return peer ? peerName(peer, state.peers, state.remoteRuntimes) : undefined;
  });
  if (!where) return null;
  return (
    <Pill title={t("mirror.tooltip")} className="min-w-0">
      <Laptop className="shrink-0" /><span className="truncate">{t("mirror.runningOn", { where })}</span>
    </Pill>
  );
}
