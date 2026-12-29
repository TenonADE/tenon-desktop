import { useShallow } from "zustand/react/shallow";
import { activityOf, currentItem } from "@/lib/steps";
import { useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { RunMark } from "./run-mark";
import { useTurnCost } from "./turn-stats";

// 和 TurnEnd 的操作行保持相同的上间距和高度，回复完成时正文才不会跳动。
const pillClass = "tn-message-meta mt-1 min-w-0 gap-2 px-1";

/** 消息流末尾的状态，过程行正在动时不显示。等你确认时由确认区说明，结束后操作和用时由 TurnEnd 显示。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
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
  const item = useSlice(sessionId, (slice) => slice.activeTurnId ? currentItem(slice.items, slice.activeTurnId) : undefined);
  if (!state || state.waiting || (!state.starting && !state.turnId)) return null;
  const { state: run, text } = state.starting ? { state: "starting" as const, text: t("turn.starting") } : activityOf(item);
  return (
    <div className={pillClass}>
      <RunMark state={run} />
      <span className="min-w-0 truncate font-semibold text-fg">{text}</span>
      {!state.starting && state.since !== undefined && <Elapsed since={state.since} />}
      {!state.starting && cost && <span className="shrink-0"> · {cost}</span>}
    </div>
  );
}
