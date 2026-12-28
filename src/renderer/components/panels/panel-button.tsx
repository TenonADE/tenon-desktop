import { SidebarSimpleIcon } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { shortcut } from "@/lib/shortcuts";
import { togglePanels, useLayout } from "@/state/layout";

/** 标题栏右侧的按钮，开合右侧边栏。 */
export function PanelButton() {
  const t = useT();
  const open = useLayout(({ panel }) => panel !== "hidden");
  return (
    <Tooltip content={t("panels.title")} shortcut={shortcut("\\")} side="bottom">
      <Button variant="ghost" size="icon" aria-label={t("panels.title")} aria-expanded={open} onClick={togglePanels}><SidebarSimpleIcon /></Button>
    </Tooltip>
  );
}
