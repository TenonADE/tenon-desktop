import { ChartBarIcon } from "@/components/ui/icons.gen";
import { useEffect, useState, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useRecords, watchUsage } from "@/state/usage";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { ToolButton } from "./tool-button";
import { Bar, percent, Ring, tone, useUsage } from "./usage";
import { UsageDetails } from "./usage-details";

function UsagePopover({ id, label, ratio, className, children }: {
  id: string; label: string; ratio?: number; className?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <PopoverTrigger render={<ToolButton strip aria-label={ratio === undefined ? label : `${label} ${percent(ratio)}`}
          className={cn("tabular-nums", className, ratio !== undefined && tone(ratio))} />}>
          {children}
        </PopoverTrigger>
      </Tooltip>
      <PopoverPopup align="end" className="quiet-scroll w-88 max-w-[calc(100vw-1rem)] overflow-y-auto p-3 text-meta">
        <UsageDetails id={id} onClose={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

/** 上下文、用量和额度，点开看同一份明细。没有数据的不显示。 */
export function Usage({ id }: { id: string }) {
  const t = useT();
  useEffect(() => watchUsage(id), [id]);
  const { full, windows } = useUsage(id);
  const measured = useRecords(id).length > 0;
  // 用得最多的一段额度，写明是哪一段。
  const highest = windows?.filter((window) => window.usedRatio !== undefined).toSorted((a, b) => b.usedRatio! - a.usedRatio!)[0];
  const quota = highest?.durationMinutes === 300 ? t("usage.window5h") : highest?.durationMinutes === 10080 ? t("usage.windowWeek") : t("usage.quota");

  return (
    <>
      {!!windows?.length && (
        <UsagePopover id={id} label={quota} ratio={highest?.usedRatio} className="@max-[560px]:hidden">
          {highest ? <><Bar ratio={highest.usedRatio!} className="w-5" />{quota} {percent(highest.usedRatio!)}</> : quota}
        </UsagePopover>
      )}
      {full !== undefined ? (
        <UsagePopover id={id} label={t("usage.context")} ratio={full}>
          <Ring ratio={full} /><span className="@max-[560px]:hidden">{t("usage.context")}</span><span>{percent(full)}</span>
        </UsagePopover>
      ) : measured && <UsagePopover id={id} label={t("usage.title")}><ChartBarIcon /></UsagePopover>}
    </>
  );
}
