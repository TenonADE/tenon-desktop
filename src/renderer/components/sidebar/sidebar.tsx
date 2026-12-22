import { Search, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { simulateDisconnect } from "@/state/actions";
import { useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { HostSwitcher } from "./host-switcher";
import { SessionList } from "./session-list";

function MockFooter() {
  const t = useT();
  return (
    <div className="flex h-7.5 items-center justify-between pr-0.5 pl-1">
      <Pill>{t("app.mock")}</Pill>
      <Tooltip content={t("app.simulateDisconnectTip")}>
        <Button variant="ghost" size="icon-sm" aria-label={t("app.simulateDisconnect")} onClick={simulateDisconnect}><Unplug /></Button>
      </Tooltip>
    </div>
  );
}

/** 任务列表。收起时向左滑到图标栏下面，宽度不变，内容不会重新折行。 */
export function Sidebar() {
  const t = useT();
  const mock = useApp((state) => state.mock);
  const open = useShell((state) => state.open);
  const dragging = useShell((state) => state.dragging);
  return (
    <aside
      className={cn(
        "flex w-[calc(var(--side)-52px)] shrink-0 flex-col",
        !dragging && "transition-[margin-left,visibility] duration-slow",
        !open && "invisible -ml-[calc(var(--side)-52px)]",
      )}
    >
      <div className="drag flex h-[61px] shrink-0 items-center justify-end pt-2 pr-3">
        <Tooltip content={t("sidebar.search")} shortcut={shortcut("K")} side="bottom">
          <Button
            variant="ghost" size="icon" aria-label={t("sidebar.search")} className="no-drag [&_svg]:size-4"
            onClick={() => useShell.setState({ palette: true })}
          >
            <Search />
          </Button>
        </Tooltip>
      </div>
      <div className="quiet-scroll min-h-0 flex-1"><SessionList /></div>
      <div className="mx-2 shrink-0 border-t border-line py-2">{mock ? <MockFooter /> : <HostSwitcher />}</div>
    </aside>
  );
}
