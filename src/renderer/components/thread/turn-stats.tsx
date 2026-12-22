import { useMemo } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { elapsedText } from "@/lib/steps";
import { compact, turnUsage } from "@/lib/usage";
import { useApp, useSlice } from "@/state/store";
import { hasUsageHistory, useRecords } from "@/state/usage";

/** 一轮末尾的耗时、输出和速度，缺哪项就不显示哪项。 */
export function TurnStats({ sessionId, turnId }: { sessionId: string; turnId: string }) {
  const t = useT();
  const supported = useApp((state) => hasUsageHistory(state, sessionId));
  const records = useRecords(sessionId);
  const items = useSlice(sessionId, (slice) => slice.items);
  const time = useSlice(sessionId, (slice) => slice.turnTimes[turnId]);
  const usage = useMemo(() => items && time && turnUsage(records, items, turnId, time), [records, items, turnId, time]);
  if (!supported || !usage) return null;
  const { duration, output, speed } = usage;
  const parts = [duration !== undefined && elapsedText(duration), output !== undefined && t("turnStats.output", { tokens: compact(output) })].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span data-turn-stats className="ml-auto min-w-0 truncate pl-3 text-xs tabular-nums">
      {parts.join(" · ")}
      {speed !== undefined && <> · <Tooltip content={t("turnStats.speedHint")}><span>{t("turnStats.speed", { speed: speed < 10 ? speed.toFixed(1) : Math.round(speed) })}</span></Tooltip></>}
    </span>
  );
}
