// 侧栏顶部的工具栏。前三个固定在窗口左上角，收起侧栏后仍在；后三个随侧栏收起。
import { ArrowLeft, ArrowRight, History, ListFilter, PanelLeft, Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { goBack, goForward, neighbor, useNavigation } from "@/state/navigation";
import { toggleSidebar, useShell, useShownHosts, useSidebarOpen } from "@/state/shell";
import { useApp } from "@/state/store";

const iconButton = "no-drag [&_svg]:size-4";

function Tool({ icon: Icon, label, keys, expanded, disabled, onClick }: {
  icon: LucideIcon; label: string; keys: string; expanded?: boolean; disabled?: boolean; onClick(): void;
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
  const page = useApp((state) => state.page);
  const navigation = useNavigation();
  const shown = useShownHosts();
  const canGoBack = useApp((state) => neighbor(navigation, state.sessions, shown, -1) !== undefined);
  const canGoForward = useApp((state) => neighbor(navigation, state.sessions, shown, 1) !== undefined);
  return (
    <div className={cn("absolute top-[23px] z-20 flex", isMac ? "left-[141px]" : "left-[68px]")}>
      <Tool icon={PanelLeft} label={t(open ? "sidebar.collapse" : "sidebar.expand")} keys="B" expanded={open} disabled={!!page} onClick={toggleSidebar} />
      <Tool icon={ArrowLeft} label={t("history.back")} keys="[" disabled={!canGoBack} onClick={goBack} />
      <Tool icon={ArrowRight} label={t("history.forward")} keys="]" disabled={!canGoForward} onClick={goForward} />
    </div>
  );
}

/** 按文件夹看，还是看全部对话。 */
function ViewMenu() {
  const t = useT();
  const allTasks = useShell((state) => state.allTasks);
  return (
    <Menu>
      <Tooltip content={t("view.label")} side="bottom">
        <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("view.label")} className={cn(iconButton, "data-popup-open:bg-hover")} />}>
          <ListFilter />
        </MenuTrigger>
      </Tooltip>
      <MenuPopup>
        <MenuRadioGroup value={allTasks} onValueChange={(value) => useShell.setState({ allTasks: value })}>
          <MenuRadioItem value={false} closeOnClick>{t("view.folders")}</MenuRadioItem>
          <MenuRadioItem value closeOnClick>{t("view.all")}</MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** 搜索、切换视图、浏览记录。侧栏最窄时正好接在“前进”后面。 */
export function SidebarTools() {
  const t = useT();
  return (
    <div className="drag flex h-[61px] shrink-0 items-center justify-end pt-2 pr-1">
      <Tool icon={Search} label={t("sidebar.search")} keys="K" onClick={() => useShell.setState({ palette: true })} />
      <ViewMenu />
      <Tool icon={History} label={t("history.title")} keys="⇧H" onClick={() => useShell.setState({ history: true })} />
    </div>
  );
}
