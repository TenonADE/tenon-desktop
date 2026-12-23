import { useShallow } from "zustand/react/shallow";
import { replyShowsStats } from "@/lib/group-timeline";
import { currentActivity, elapsedText } from "@/lib/steps";
import { turnErrorText } from "@/lib/runtime-status";
import { useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { cardClass } from "./row";
import { Elapsed } from "./elapsed";
import { useProjectRoot } from "./scope";
import { CircleSlash, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";

const NineDots = () => (
  <span aria-hidden className="tn-nine">{Array.from({ length: 9 }, (_, at) => <i key={at} style={{ animationDelay: `${((at % 3) + Math.floor(at / 3)) * 120}ms` }} />)}</span>
);

/** 消息流末尾的一行：正在做什么、用了多久，或者上一轮怎么结束的。等你确认时由确认区说明，这里不显示。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
  const root = useProjectRoot(sessionId);
  const state = useApp(useShallow((app) => {
    const slice = app.sessions[sessionId];
    if (!slice) return;
    const turnId = slice.activeTurnId ?? slice.latestTurn?.id;
    const time = turnId === undefined ? undefined : slice.turnTimes[turnId];
    // 有回复时用时已写在回复末尾。
    const reply = slice.items.findLast((item) => item.turnId === turnId && item.type === "agentMessage" && item.text);
    const replied = reply?.type === "agentMessage" && replyShowsStats(reply);
    return {
      waiting: slice.pendingRequests.length > 0,
      starting: !slice.runStarted || slice.sending,
      turnId: slice.activeTurnId,
      since: slice.turnStartedAt ?? time?.startedAt,
      took: !replied && time?.startedAt !== undefined && time.endedAt !== undefined ? time.endedAt - time.startedAt : undefined,
      last: slice.lastTurn,
    };
  }));
  const activity = useSlice(sessionId, (slice) => slice.activeTurnId && currentActivity(slice.items, slice.activeTurnId, root));
  if (!state || state.waiting) return null;
  const { last } = state;
  const took = state.took !== undefined && t("turn.took", { time: elapsedText(state.took) });

  if (state.starting || state.turnId) {
    return (
      <div className="flex h-5 min-w-0 items-center gap-2 text-[12.5px] leading-5 text-fg-subtle">
        <NineDots />
        {!state.starting && state.since !== undefined && <><Elapsed since={state.since} /><span aria-hidden>·</span></>}
        <span className="tn-shine min-w-0 truncate">{state.starting ? t("turn.starting") : activity}</span>
      </div>
    );
  }
  if (last?.status === "failed") {
    // 有分类时显示对应提示，原生原因放在后面供核对。
    return (
      <div role="alert" className={cn(cardClass, "flex gap-2.5 px-3.5 py-2.5")}>
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-error" />
        <span className="selectable min-w-0 break-words text-fg">
          {last.error ? turnErrorText(last.error) : t("turnError.other")}{last.reason ? `：${last.reason}` : ""}
          {took && <span className="mt-0.5 block text-xs text-fg-subtle">{took}</span>}
        </span>
      </div>
    );
  }
  if (last?.status === "cancelled") {
    return <div className="flex h-5 items-center gap-2 text-[12.5px] text-fg-subtle"><CircleSlash className="size-3.5" />{t("turn.interrupted")}{took && ` · ${took}`}</div>;
  }
  return null;
}
