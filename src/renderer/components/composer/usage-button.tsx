import { ChartBarIcon } from "@phosphor-icons/react";
import { useEffect, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useRecords, watchUsage } from "@/state/usage";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { ToolButton } from "./tool-button";
import { Bar, percent, Ring, tone, useUsage } from "./usage";
import { UsageDetails } from "./usage-details";

/** 上下文、用量和额度，点开看同一份明细。没有数据的不显示。 */
export function Usage({ id }: { id: string }) {
  const t = useT();
  useEffect(() => watchUsage(id), [id]);
  const { full, windows } = useUsage(id);
  const measured = useRecords(id).length > 0;
  // 用得最多的一段额度，写明是哪一段。
  const highest = windows?.filter((window) => window.usedRatio !== undefined).toSorted((a, b) => b.usedRatio! - a.usedRatio!)[0];
  const quota = highest?.durationMinutes === 300 ? t("usage.window5h") : highest?.durationMinutes === 10080 ? t("usage.windowWeek") : t("usage.quota");

  const button = (label: string, ratio: number | undefined, className: string | undefined, content: ReactNode) => (
    <Popover>
      <Tooltip content={label}>
        <PopoverTrigger render={<ToolButton strip aria-label={ratio === undefined ? label : `${label} ${percent(ratio)}`}
          className={cn("tabular-nums", className, ratio !== undefined && tone(ratio))} />}>
          {content}
        </PopoverTrigger>
      </Tooltip>
      <PopoverPopup align="end" className="quiet-scroll w-80 overflow-y-auto p-3 text-meta"><UsageDetails id={id} /></PopoverPopup>
    </Popover>
  );
  return (
    <>
      {!!windows?.length && button(quota, highest?.usedRatio, "@max-[560px]:hidden", highest
        ? <><Bar ratio={highest.usedRatio!} className="w-5" />{quota} {percent(highest.usedRatio!)}</> : quota)}
      {full !== undefined ? button(t("usage.context"), full, undefined,
        <><Ring ratio={full} /><span className="@max-[560px]:hidden">{t("usage.context")}</span><span className="@max-[400px]:hidden">{percent(full)}</span></>)
        : measured && button(t("usage.title"), undefined, undefined, <ChartBarIcon />)}
    </>
  );
}
