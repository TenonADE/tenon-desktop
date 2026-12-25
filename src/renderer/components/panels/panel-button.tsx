import { SidebarSimpleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { shortcut } from "@/lib/shortcuts";
import { togglePanels, usePlace, usePlaceState } from "@/state/panels";

/** 标题栏右侧的按钮，开合右侧边栏。 */
export function PanelButton() {
  const t = useT();
  const { open } = usePlaceState(usePlace().key);
  return (
    <Tooltip content={t("panels.title")} shortcut={shortcut("\\")} side="bottom">
      <Button variant="ghost" size="icon-sm" aria-label={t("panels.title")} aria-expanded={open} onClick={togglePanels}><SidebarSimpleIcon /></Button>
    </Tooltip>
  );
}
