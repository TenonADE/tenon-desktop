import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { StatusMark } from "@/components/sidebar/status-slot";
import { currentActivity } from "@/lib/steps";
import { hasBackgroundWork } from "@/state/session-reducer";
import { useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { useProjectRoot } from "./scope";

const NineDots = () => (
  <span aria-hidden className="tn-nine">{Array.from({ length: 9 }, (_, at) => <i key={at} style={{ animationDelay: `${((at % 3) + Math.floor(at / 3)) * 120}ms` }} />)}</span>
);

const pillClass = "glass mt-2 flex h-button w-fit max-w-full min-w-0 items-center gap-2 rounded-full px-3 text-ui text-fg-subtle";

/** 消息流末尾的一行：正在做什么、用了多久。等你确认时由确认区说明，这里不显示。结束后换成卡片里的末行，见 TurnEnd；后台还有工作时说明还没完。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
  const root = useProjectRoot(sessionId);
  const state = useApp(useShallow((app) => {
    const slice = app.sessions[sessionId];
    if (!slice) return;
    const { activeTurnId: turnId } = slice;
    return {
      waiting: slice.pendingRequests.length > 0,
      starting: !slice.runStarted || slice.sending,
      turnId,
      since: slice.turnStartedAt ?? (turnId === undefined ? undefined : slice.turnTimes[turnId]?.startedAt),
    };
  }));
  const activity = useSlice(sessionId, (slice) => slice.activeTurnId && currentActivity(slice.items, slice.activeTurnId, root));
  // 后台工作要遍历历史条目，只在这个对话有变化时重新查。
  const quiet = useSlice(sessionId, (slice) => slice.activeTurnId === undefined ? slice : undefined);
  const background = useMemo(() => !!quiet && hasBackgroundWork(quiet), [quiet]);
  if (!state || state.waiting) return null;
  if (!state.starting && !state.turnId) {
    return background && <div role="status" className={pillClass}><StatusMark status="background" />{t("turn.background")}</div>;
  }
  return (
    <div className={pillClass}>
      <NineDots />
      {!state.starting && state.since !== undefined && <><Elapsed since={state.since} /><span aria-hidden>·</span></>}
      <span className="tn-shine min-w-0 truncate">{state.starting ? t("turn.starting") : activity}</span>
    </div>
  );
}
