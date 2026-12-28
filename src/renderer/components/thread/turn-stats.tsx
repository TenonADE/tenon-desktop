import { ChartBarIcon } from "@/components/ui/icons.gen";
import { useMemo } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { intlLocale, useT } from "@/i18n";
import { hourMinute } from "@/lib/ago";
import { elapsedText } from "@/lib/steps";
import { compact, costLabel, formatCost, turnUsage } from "@/lib/usage";
import { sessionRuntime, useApp, useSlice } from "@/state/store";
import { useRecords } from "@/state/usage";

/** Agent 上报的是累计金额。只跟随同一次运行的最新一轮，不回填历史回复。 */
export function useTurnCost(sessionId: string, turnId: string | undefined) {
  const t = useT();
  return useApp((state) => {
    const slice = state.sessions[sessionId];
    if (!turnId || slice?.latestTurn?.id !== turnId || slice.usage?.runId !== slice.latestTurn.runId) return;
    const cost = slice.usage.costUsd;
    if (cost === undefined) return;
    const harness = slice.session && sessionRuntime(state, slice.session)?.harness;
    const scope = costLabel(harness, slice.items);
    const key = scope === "usage.costRun" ? "turnStats.runTotal"
      : scope === "usage.costSince" ? "turnStats.afterRefresh"
      : harness && !slice.before ? "turnStats.sessionTotal" : "turnStats.total";
    return t(key, { amount: formatCost(cost) });
  });
}

/** 时间来自这一轮的结束事件。悬停可查看完整日期和原有的输出统计。 */
export function TurnStats({ sessionId, turnId }: { sessionId: string; turnId: string }) {
  const t = useT();
  const records = useRecords(sessionId);
  const items = useSlice(sessionId, (slice) => slice.items);
  const time = useSlice(sessionId, (slice) => slice.turnTimes[turnId]);
  const usage = useMemo(() => items && time && turnUsage(records, items, turnId, time), [records, items, turnId, time]);
  const cost = useTurnCost(sessionId, turnId);
  const at = time?.endedAt;
  const { duration, output, speed } = usage ?? {};
  if (at === undefined && !cost && output === undefined) return null;
  const stats = [
    duration !== undefined && duration >= 0 && t("turnStats.elapsed", { time: elapsedText(duration) }),
    cost,
  ].filter(Boolean).join(" · ");
  const details = [
    output !== undefined && t("turnStats.output", { tokens: compact(output) }),
    speed !== undefined && t("turnStats.speed", { speed: speed < 10 ? speed.toFixed(1) : Math.round(speed) }),
  ].filter(Boolean).join(" · ");
  const line = (
    <span data-turn-stats className="min-w-0 truncate text-meta tabular-nums">
      {at !== undefined && <time dateTime={new Date(at).toISOString()}>{hourMinute(at)}</time>}
      {at !== undefined && stats && " · "}{stats}
      {at === undefined && !cost && <ChartBarIcon aria-label={details} className="size-icon-sm" />}
    </span>
  );
  if (at === undefined && !details) return line;
  return (
    <Tooltip content={<>
      {at !== undefined && <div>{new Date(at).toLocaleString(intlLocale())}</div>}
      {details && <div>{details}</div>}
      {speed !== undefined && <div>{t("turnStats.speedHint")}</div>}
    </>}>{line}</Tooltip>
  );
}
