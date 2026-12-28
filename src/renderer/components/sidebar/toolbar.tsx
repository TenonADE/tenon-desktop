// 侧栏顶部。折叠、后退、前进固定在窗口左上角，收起侧栏后仍在；其余随侧栏收起。
import { ArrowLeftIcon, ArrowRightIcon, ClockCounterClockwiseIcon, MagnifyingGlassIcon, SidebarSimpleIcon, type Icon as IconType } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { toggleSidebar, useLeftOpen, useSidebarOpen } from "@/state/layout";
import { goBack, goForward, neighbor, useNavigation } from "@/state/navigation";
import { showActivity, useShell, useShownHosts } from "@/state/shell";
import { isFullPage, useApp } from "@/state/store";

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

/** 折叠、后退、前进。图标栏比 macOS 的窗口按钮窄，这一组接在窗口按钮右边；左侧面板只剩图标栏时浮在主区上。整页不带侧栏，不能折叠。 */
export function WindowTools() {
  const t = useT();
  const open = useSidebarOpen();
  const inside = useLeftOpen();
  const full = useApp(isFullPage);
  const navigation = useNavigation();
  const shown = useShownHosts();
  const canGoBack = useApp((state) => neighbor(navigation, state, shown, -1) !== undefined);
  const canGoForward = useApp((state) => neighbor(navigation, state, shown, 1) !== undefined);
  return (
    <div className={cn("absolute top-4 z-20 flex rounded-full", isMac ? "left-23" : "left-17", !inside && "bg-raised shadow-card")}>
      <Tool icon={SidebarSimpleIcon} label={t(open ? "sidebar.collapse" : "sidebar.expand")} keys="B" expanded={open} disabled={full} onClick={toggleSidebar} />
      <Tool icon={ArrowLeftIcon} label={t("history.back")} keys="[" disabled={!canGoBack} onClick={goBack} />
      <Tool icon={ArrowRightIcon} label={t("history.forward")} keys="]" disabled={!canGoForward} onClick={goForward} />
    </div>
  );
}

const views = [[false, "sidebar.byFolder"], [true, "activity.short"]] as const;

/** 浏览记录、标题和视图切换、搜索。 */
export function SidebarTools() {
  const t = useT();
  const activity = useShell((state) => state.activity);
  return (
    <>
      <div className="drag flex h-12 shrink-0 items-center justify-end pr-2.5">
        <Tool icon={ClockCounterClockwiseIcon} label={t("history.title")} keys="⇧H" onClick={() => useShell.setState({ history: true })} />
      </div>
      <div className="@container flex shrink-0 items-center gap-1.5 px-3 pb-2">
        <h2 className="mr-auto min-w-0 truncate text-page">{t("sidebar.tasks")}</h2>
        {views.map(([on, label]) => (
          <button
            key={label} type="button" aria-pressed={activity === on} onClick={() => showActivity(on)}
            className="h-7 shrink-0 rounded-full px-2 text-ui @min-[240px]:px-3 font-medium text-fg-muted outline-none transition-colors hover:text-fg focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-fg"
          >
            {t(label)}
          </button>
        ))}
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
