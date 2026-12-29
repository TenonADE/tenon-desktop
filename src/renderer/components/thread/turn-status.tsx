import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { StatusMark } from "@/components/sidebar/status-slot";
import { currentActivity } from "@/lib/steps";
import { hasBackgroundWork } from "@/state/session-reducer";
import { useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { CurrentStep } from "./steps";
import { useFileRoots } from "./scope";
import { useTurnCost } from "./turn-stats";

const NineDots = () => (
  <span aria-hidden className="tn-nine">{Array.from({ length: 9 }, (_, at) => <i key={at} style={{ animationDelay: `${((at % 3) + Math.floor(at / 3)) * 120}ms` }} />)}</span>
);

// 和 TurnEnd 的操作行保持相同的上间距和高度，回复完成时正文才不会跳动。
const pillClass = "tn-message-meta mt-1 min-w-0 px-1";

/** 消息流末尾的状态。等你确认时由确认区说明，结束后操作和用时由 TurnEnd 显示。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
  const roots = useFileRoots(sessionId);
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
  const cost = useTurnCost(sessionId, state?.turnId);
  const activity = useSlice(sessionId, (slice) => slice.activeTurnId && currentActivity(slice.items, slice.activeTurnId));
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
      {!state.starting && state.since !== undefined && <><Elapsed since={state.since} /><span aria-hidden> · </span></>}
      <span className="tn-shine min-w-0 truncate">
        {state.starting ? t("turn.starting") : typeof activity === "object" ? <CurrentStep step={activity} roots={roots} /> : activity}
      </span>
      {!state.starting && cost && <span className="shrink-0"> · {cost}</span>}
    </div>
  );
}
