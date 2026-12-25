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

/** 对话长度、用量和额度，点开看同一份明细。没有数据的不显示。 */
export function Usage({ id }: { id: string }) {
  const t = useT();
  useEffect(() => watchUsage(id), [id]);
  const { full, windows } = useUsage(id);
  const measured = useRecords(id).length > 0;
  const used = windows?.flatMap((window) => window.usedRatio ?? []) ?? [];
  const highest = used.length ? Math.max(...used) : undefined;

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
      {!!windows?.length && button(t("usage.quota"), highest, "@max-[560px]:hidden", highest === undefined ? t("usage.quota")
        : <><Bar ratio={highest} className="w-5" />{percent(highest)}</>)}
      {full !== undefined ? button(t("usage.context"), full, undefined,
        <><Ring ratio={full} /><span className="@max-[400px]:hidden">{percent(full)}</span></>)
        : measured && button(t("usage.title"), undefined, undefined, <ChartBarIcon />)}
    </>
  );
}
