import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { currentActivity, elapsedText } from "@/lib/steps";
import { formatTokens, turnErrorText } from "@/lib/runtime-status";
import { useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { cardClass } from "./row";
import { useProjectRoot } from "./scope";
import { CircleSlash, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <><span className="tabular-nums">{elapsedText(now - since)}</span><span aria-hidden>·</span></>;
}

const NineDots = () => (
  <span aria-hidden className="tn-nine">{Array.from({ length: 9 }, (_, at) => <i key={at} style={{ animationDelay: `${((at % 3) + Math.floor(at / 3)) * 120}ms` }} />)}</span>
);

/** 消息流末尾的一行：正在做什么、用了多久，或者上一轮怎么结束的。等你确认时由确认区说明，这里不显示。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
  const root = useProjectRoot(sessionId);
  const state = useApp(useShallow((app) => {
    const slice = app.sessions[sessionId];
    return slice && {
      waiting: slice.pendingRequests.length > 0,
      starting: !slice.runStarted || slice.sending,
      turnId: slice.activeTurnId,
      since: slice.turnStartedAt,
      last: slice.lastTurn,
      usage: slice.usage,
    };
  }));
  const activity = useSlice(sessionId, (slice) => slice.activeTurnId && currentActivity(slice.items, slice.activeTurnId, root));
  if (!state || state.waiting) return null;
  const { last, usage } = state;

  if (state.starting || state.turnId) {
    return (
      <div className="flex h-5 min-w-0 items-center gap-2 text-[12.5px] leading-5 text-fg-subtle">
        <NineDots />
        {!state.starting && state.since !== undefined && <Elapsed since={state.since} />}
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
        </span>
      </div>
    );
  }
  if (last?.status === "cancelled") {
    return <div className="flex h-5 items-center gap-2 text-[12.5px] text-fg-subtle"><CircleSlash className="size-3.5" />{t("turn.interrupted")}</div>;
  }
  if (!usage) return null;
  return (
    <div className="h-5 text-xs text-fg-subtle tabular-nums">
      {t("turn.usage", { input: formatTokens(usage.inputTokens), output: formatTokens(usage.outputTokens) })}
    </div>
  );
}
