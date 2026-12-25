// 侧栏顶部的工具栏。前三个固定在窗口左上角，收起侧栏后仍在；后三个随侧栏收起。
import {
  ArrowLeftIcon, ArrowRightIcon, ClockCounterClockwiseIcon, FunnelIcon, MagnifyingGlassIcon, SidebarSimpleIcon, type Icon as IconType,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { goBack, goForward, neighbor, useNavigation } from "@/state/navigation";
import { toggleActivity, toggleSidebar, useShell, useShownHosts, useSidebarOpen } from "@/state/shell";
import { isFullPage, useApp } from "@/state/store";

const iconButton = "no-drag [&_svg]:size-icon-toolbar";

function Tool({ icon: Icon, label, keys, expanded, disabled, onClick }: {
  icon: IconType; label: string; keys: string; expanded?: boolean; disabled?: boolean; onClick(): void;
}) {
  return (
    <Tooltip content={label} shortcut={shortcut(keys)} side="bottom">
      <Button variant="ghost" size="icon-sm" aria-label={label} aria-expanded={expanded} disabled={disabled} className={iconButton} onClick={onClick}>
        <Icon />
      </Button>
    </Tooltip>
  );
}

/** 折叠、后退、前进。macOS 上紧跟窗口按钮。整页不带侧栏，不能折叠。 */
export function WindowTools() {
  const t = useT();
  const open = useSidebarOpen();
  const full = useApp(isFullPage);
  const navigation = useNavigation();
  const shown = useShownHosts();
  const canGoBack = useApp((state) => neighbor(navigation, state, shown, -1) !== undefined);
  const canGoForward = useApp((state) => neighbor(navigation, state, shown, 1) !== undefined);
  return (
    <div className={cn("absolute top-[23px] z-20 flex", isMac ? "left-[141px]" : "left-[68px]")}>
      <Tool icon={SidebarSimpleIcon} label={t(open ? "sidebar.collapse" : "sidebar.expand")} keys="B" expanded={open} disabled={full} onClick={toggleSidebar} />
      <Tool icon={ArrowLeftIcon} label={t("history.back")} keys="[" disabled={!canGoBack} onClick={goBack} />
      <Tool icon={ArrowRightIcon} label={t("history.forward")} keys="]" disabled={!canGoForward} onClick={goForward} />
    </div>
  );
}

/** 按下时侧栏显示活动视图，再点一次回到按文件夹。 */
function ActivityToggle() {
  const t = useT();
  const activity = useShell((state) => state.activity);
  return (
    <Tooltip content={t("activity.view")} side="bottom">
      <Button
        variant="ghost" size="icon-sm" aria-label={t("activity.view")} aria-pressed={activity} onClick={toggleActivity}
        className={cn(iconButton, activity && "bg-selected text-link hover:bg-selected hover:text-link")}
      >
        <FunnelIcon />
      </Button>
    </Tooltip>
  );
}

/** 搜索、活动视图、浏览记录。侧栏最窄时正好接在“前进”后面。 */
export function SidebarTools() {
  const t = useT();
  return (
    <div className="drag flex h-[61px] shrink-0 items-center justify-end pt-2 pr-1">
      <Tool icon={MagnifyingGlassIcon} label={t("sidebar.search")} keys="K" onClick={() => useShell.setState({ palette: true })} />
      <ActivityToggle />
      <Tool icon={ClockCounterClockwiseIcon} label={t("history.title")} keys="⇧H" onClick={() => useShell.setState({ history: true })} />
    </div>
  );
}
