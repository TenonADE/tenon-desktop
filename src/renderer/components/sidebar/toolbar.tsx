// 侧栏顶部。折叠、后退、前进固定在窗口左上角，收起侧栏后仍在；其余随侧栏收起。
import { ArrowLeftIcon, ArrowRightIcon, ClockCounterClockwiseIcon, FolderIcon, MagnifyingGlassIcon, PulseIcon, SidebarSimpleIcon, type Icon as IconType } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { toggleSidebar, useSidebarOpen } from "@/state/layout";
import { goBack, goForward, neighbor, useNavigation } from "@/state/navigation";
import { showActivity, useShell, useShownHosts } from "@/state/shell";
import { useApp } from "@/state/store";
import { ArchivedTasks } from "./archived-tasks";

function Tool({ icon: Icon, label, keys, expanded, disabled, onClick }: {
  icon: IconType; label: string; keys: string; expanded?: boolean; disabled?: boolean; onClick(): void;
}) {
  return (
    <Tooltip content={label} shortcut={shortcut(keys)} side="bottom">
      <Button variant="ghost" size="icon" aria-label={label} aria-expanded={expanded} disabled={disabled} className="no-drag size-8 rounded-full [&_svg]:size-icon-toolbar" onClick={onClick}>
        <Icon />
      </Button>
    </Tooltip>
  );
}

/** 折叠、后退、前进。图标栏比 macOS 的窗口按钮窄，这一组接在窗口按钮右边；左侧面板只剩图标栏时浮在主区上。 */
export function WindowTools() {
  const t = useT();
  const open = useSidebarOpen();
  const navigation = useNavigation();
  const shown = useShownHosts();
  const canGoBack = useApp((state) => neighbor(navigation, state, shown, -1) !== undefined);
  const canGoForward = useApp((state) => neighbor(navigation, state, shown, 1) !== undefined);
  return (
    <div className={cn("absolute top-4 z-20 flex rounded-full", isMac ? "left-23" : "left-17", !open && "bg-card shadow-card")}>
      <Tool icon={SidebarSimpleIcon} label={t(open ? "sidebar.collapse" : "sidebar.expand")} keys="B" expanded={open} onClick={toggleSidebar} />
      <Tool icon={ArrowLeftIcon} label={t("history.back")} keys="[" disabled={!canGoBack} onClick={goBack} />
      <Tool icon={ArrowRightIcon} label={t("history.forward")} keys="]" disabled={!canGoForward} onClick={goForward} />
    </div>
  );
}

/** 浏览记录、标题和视图切换、搜索。 */
export function SidebarTools() {
  const t = useT();
  const activity = useShell((state) => state.activity);
  return (
    <>
      <div className="drag flex h-12 shrink-0 items-center justify-end pr-2.5">
        <Tool icon={ClockCounterClockwiseIcon} label={t("history.title")} keys="⇧H" onClick={() => useShell.setState({ history: true })} />
      </div>
      <div className="flex shrink-0 items-center gap-1.5 pr-2.5 pb-2 pl-3">
        <h2 className="mr-auto text-page">{t("sidebar.tasks")}</h2>
        <Segmented
          label={t("sidebar.view")} value={activity ? "status" : "project"} onChange={(view) => showActivity(view === "status")}
          options={[
            { value: "project", label: t("sidebar.byFolder"), icon: FolderIcon },
            { value: "status", label: t("activity.short"), icon: PulseIcon },
          ]}
        />
        <ArchivedTasks />
      </div>
      <button
        type="button" aria-label={t("sidebar.search")} onClick={() => useShell.setState({ palette: true })}
        className="mx-3 mb-2 flex h-8 shrink-0 items-center gap-2 rounded-full bg-field px-3 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        <MagnifyingGlassIcon aria-hidden className="size-icon" />{t("sidebar.search")}<span aria-hidden className="text-fg-subtle">{shortcut("K")}</span>
      </button>
    </>
  );
}
