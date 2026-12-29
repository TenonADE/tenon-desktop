import { Pill } from "@/components/ui/pill";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { currentPeer } from "@/state/session-reducer";
import { peerName } from "@/lib/remote";
import { peerHostId, sessionHost, useApp } from "@/state/store";
import { useT } from "@/i18n";

/** 会话标题旁：agent 在其他电脑上运行时标出那台电脑。会话和历史仍在项目所在电脑。和计划放得下时排在前面，放不下时让给计划。 */
export function RemotePill({ sessionId }: { sessionId: string }) {
  const t = useT();
  const peer = useApp((state) => state.sessions[sessionId] && currentPeer(state.sessions[sessionId]));
  const where = useApp((state) => {
    const host = sessionHost(state, sessionId);
    return peer && host && peerName(peer, host.peers, host.remoteRuntimes);
  });
  const hostId = useApp((state) => peer && peerHostId(state, peer));
  if (!where) return null;
  return (
    <Pill title={t("remote.tooltip", { where })} className="ml-2 shrink-0 @min-[34em]:-order-1 @min-[34em]:max-w-[16em]">
      <HostIcon hostId={hostId} glyph="size-glyph-small" className="size-icon-sm" /><LocalMark hostId={hostId} /><span className="truncate">{t("remote.runningOn", { where })}</span>
    </Pill>
  );
}
