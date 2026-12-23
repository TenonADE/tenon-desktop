import { Pill } from "@/components/ui/pill";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { currentPeer } from "@/state/session-reducer";
import { runHostId, runHostName, useApp } from "@/state/store";
import { useT } from "@/i18n";

/** 会话标题旁：agent 在其他电脑上用镜像运行时标出那台电脑。会话和历史仍在项目所在电脑。 */
export function MirrorPill({ sessionId }: { sessionId: string }) {
  const t = useT();
  const where = useApp((state) => {
    const slice = state.sessions[sessionId];
    const peer = slice && currentPeer(slice);
    return peer ? runHostName(state, sessionId) : undefined;
  });
  const hostId = useApp((state) => runHostId(state, sessionId));
  if (!where) return null;
  return (
    <Pill title={t("mirror.tooltip")} className="min-w-0">
      <HostIcon hostId={hostId} /><LocalMark hostId={hostId} /><span className="truncate">{t("mirror.runningOn", { where })}</span>
    </Pill>
  );
}
