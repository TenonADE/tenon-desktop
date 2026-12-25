import { ListDashesIcon } from "@phosphor-icons/react";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/composer/popover";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { shortcut } from "@/lib/shortcuts";
import { toggleOverview, useShell } from "@/state/shell";
import { OverviewSections } from "./sections";

/** 标题栏右侧的按钮：主区放得下时显示或隐藏卡片，放不下时打开内容相同的弹层。 */
export function OverviewButton({ sessionId }: { sessionId: string }) {
  const t = useT();
  const wide = useShell((state) => state.overviewSpace === "wide");
  const shown = useShell((state) => state.overview);
  const popup = useShell((state) => state.overviewPopup);
  const label = t("overview.title");
  const tooltip = { content: label, shortcut: shortcut("⇧O"), side: "bottom" } as const;
  if (wide) {
    return (
      <Tooltip {...tooltip}>
        <Button variant="ghost" size="icon-sm" aria-label={label} aria-expanded={shown} onClick={toggleOverview}><ListDashesIcon /></Button>
      </Tooltip>
    );
  }
  return (
    <Popover open={popup} onOpenChange={(overviewPopup) => useShell.setState({ overviewPopup })}>
      <Tooltip {...tooltip}>
        <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} />}><ListDashesIcon /></PopoverTrigger>
      </Tooltip>
      {/* 始终在标题栏下面，内容再长也不翻到别处。 */}
      <PopoverPopup side="bottom" align="end" aria-label={label} className="max-h-[calc(100vh-64px)] w-66 overflow-y-auto">
        <OverviewSections key={sessionId} sessionId={sessionId} />
      </PopoverPopup>
    </Popover>
  );
}
