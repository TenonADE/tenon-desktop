import { PanelLeft, ShieldCheck, Waypoints } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { superAgent } from "@/lib/plugins";
import { isMac, shortcut } from "@/lib/shortcuts";
import { currentPeer } from "@/state/session-reducer";
import { SIDEBAR, toggleSidebar, useShell } from "@/state/shell";
import { sessionRuntimeLabel, useApp } from "@/state/store";
import { CommandPalette } from "./command-palette";
import { ConnectHostDialog } from "./connect-host-dialog";
import { ConnectionBanner } from "./connection-banner";
import { Home } from "./home";
import { MirrorPill } from "./mirror-pill";
import { OverviewButton } from "./overview/overview-button";
import { Rail } from "./rail";
import { SessionSettings } from "./settings/session-settings";
import { SettingsDialog } from "./settings/settings-dialog";
import { MAIN_SPACE, ResizeHandle } from "./sidebar/resize-handle";
import { Sidebar } from "./sidebar/sidebar";
import { TaskView } from "./task-view";
import { useShortcuts } from "./use-shortcuts";

/** 侧栏开关固定在窗口左上角，macOS 上紧跟窗口按钮，收起侧栏后位置不变。 */
function SidebarToggle() {
  const t = useT();
  const open = useShell((state) => state.open);
  const label = t(open ? "sidebar.collapse" : "sidebar.expand");
  return (
    <Tooltip content={label} shortcut={shortcut("B")} side="bottom">
      <Button
        variant="ghost" size="icon" aria-label={label} aria-expanded={open} onClick={toggleSidebar}
        className={cn("no-drag absolute top-[21px] z-20 [&_svg]:size-4", isMac ? "left-[141px]" : "left-[68px]")}
      >
        <PanelLeft />
      </Button>
    </Tooltip>
  );
}

function Header() {
  const t = useT();
  const open = useShell((state) => state.open);
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.title : undefined));
  const agent = useApp((state) => !!superAgent(selectedId ? state.sessions[selectedId]?.session?.plugins : state.draft.plugins, state.plugins));
  const runtime = useApp((state) => {
    const slice = selectedId ? state.sessions[selectedId] : undefined;
    return slice ? sessionRuntimeLabel(state, slice.session?.runtimeId, currentPeer(slice)) : undefined;
  });
  const unattended = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.unattended === true : false));
  return (
    <header
      className={cn("drag flex h-13 shrink-0 items-center gap-2 pr-3 transition-[padding] duration-slow", open ? "pl-5" : isMac ? "pl-29" : "pl-12")}
    >
      {/* 首页自己有大标题，顶栏只留给读屏。 */}
      <h1 className={selectedId ? "min-w-0 truncate text-[13px] font-medium" : "sr-only"}>{selectedId ? title || t("common.unnamedSession") : t(agent ? "app.newSuperAgent" : "app.newSession")}</h1>
      {selectedId && agent && <Pill><Waypoints />{t("app.superAgent")}</Pill>}
      {runtime && <Pill>{runtime}</Pill>}
      {selectedId && <MirrorPill sessionId={selectedId} />}
      {unattended && (
        <Pill className="border-status-waiting text-status-waiting"><ShieldCheck />{t("app.unattended")}</Pill>
      )}
      {selectedId && (
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1">
          <SessionSettings key={selectedId} sessionId={selectedId} />
          <OverviewButton sessionId={selectedId} />
        </div>
      )}
    </header>
  );
}

function Main() {
  const selectedId = useApp((state) => state.selectedId);
  const hostId = useApp((state) => state.host?.id);
  const open = useShell((state) => state.open);
  const dragging = useShell((state) => state.dragging);
  return (
    <main
      key={hostId ?? "local"}
      className={cn(
        "my-2 mr-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-app",
        !dragging && "transition-[margin-left] duration-slow", !open && "ml-2",
      )}
    >
      <Header />
      <ConnectionBanner />
      {selectedId ? <TaskView sessionId={selectedId} /> : <Home />}
    </main>
  );
}

/** 只有它订阅侧栏宽度，拖动时里面的组件不重渲染。 */
function Frame({ children }: { children: ReactNode }) {
  const width = useShell((state) => state.width);
  return (
    <div
      className="relative flex h-full overflow-hidden bg-sidebar"
      style={{ "--side": `clamp(${SIDEBAR.min}px, ${width}px, calc(100vw - ${MAIN_SPACE}px))` } as CSSProperties}
    >
      {children}
    </div>
  );
}

export function AppShell() {
  useShortcuts();
  return (
    <Frame>
      <div className="drag absolute inset-x-0 top-0 h-2" />
      <Rail />
      <Sidebar />
      <Main />
      {/* 可点的区域要排在拖动窗口的区域之后，否则点击会被当成拖窗口。 */}
      <SidebarToggle />
      <ResizeHandle />
      <SettingsDialog />
      <ConnectHostDialog />
      <CommandPalette />
    </Frame>
  );
}
