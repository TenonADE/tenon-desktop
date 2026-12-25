import { CaretRightIcon, ChatsIcon, ShieldCheckIcon } from "@phosphor-icons/react";
import { useEffect, type CSSProperties, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/shortcuts";
import { newTopic, openSession, setPage } from "@/state/actions";
import { useLayout, useLeftOpen } from "@/state/layout";
import { boardOf } from "@/state/panels";
import { MAIN_SPACE, SIDEBAR, useShell } from "@/state/shell";
import { composerHost, isSuperAgent, sessionRuntimeLabel, titleOf, useApp } from "@/state/store";
import { DropArea } from "./composer/attachments";
import { CommandPalette } from "./command-palette";
import { DisplayDialog } from "./computers/display-dialog";
import { AddHostDialog, RemoveHostDialog, RemoveProjectDialog } from "./computers/host-dialogs";
import { DirectoryDialog } from "./computers/directory-dialog";
import { ConnectHostDialog } from "./connect-host-dialog";
import { HistoryDialog } from "./history-dialog";
import { Home } from "./home";
import { Lightbox } from "./lightbox";
import { MirrorPill } from "./mirror-pill";
import { NewAgentDialog } from "./new-agent-dialog";
import { OverviewButton } from "./overview/overview-button";
import { BoardButton } from "./panels/board-button";
import { PanelButton } from "./panels/panel-button";
import { PluginPageView } from "./panels/plugin-page";
import { SidePanel } from "./panels/side-panel";
import { PluginsPage } from "./plugins/list";
import { TaskAvatar } from "./project-avatar";
import { Rail } from "./rail";
import { SessionSettings } from "./settings/session-settings";
import { SettingsNav, SettingsPage } from "./settings/settings-page";
import { SuperAgentPage } from "./settings/super-agent-page";
import { ResizeHandle } from "./sidebar/resize-handle";
import { AgentMark } from "./sidebar/agents";
import { SidebarDialogs } from "./sidebar/dialogs";
import { Sidebar } from "./sidebar/sidebar";
import { Place } from "./sidebar/tall-task";
import { WindowTools } from "./sidebar/toolbar";
import { TaskView } from "./task-view";
import { TopBar } from "./top-bar";
import { useShortcuts } from "./use-shortcuts";

/** 话题标题前面的总管名，点击回到主对话。 */
function MainLink({ id }: { id: string }) {
  const name = useApp((state) => titleOf(state.sessions[id]?.session));
  const hostId = useApp((state) => composerHost(state).id);
  return (
    <>
      <button
        type="button" title={name} onClick={() => openSession(id, hostId)}
        className="no-drag max-w-2/5 min-w-0 shrink truncate rounded-sm text-ui text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        {name}
      </button>
      <CaretRightIcon aria-hidden className="-mx-1 size-icon shrink-0 text-fg-subtle" />
    </>
  );
}

function Header() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? titleOf(state.sessions[selectedId]?.session) : undefined));
  const agent = useApp((state) => !!selectedId && isSuperAgent(state, selectedId));
  const topicOf = useApp((state) => selectedId ? state.sessions[selectedId]?.session?.topicOf : state.draft.topic?.mainId);
  const canOpen = useApp((state) => agent && composerHost(state).connection.status === "open" && composerHost(state).features.topics);
  const runtime = useApp((state) => selectedId ? sessionRuntimeLabel(state, selectedId) : undefined);
  // Domo 的右侧边栏由任务面板的按钮开合。
  const panels = useApp((state) => composerHost(state).features.plugins && !(selectedId && boardOf(state, selectedId)));
  const unattended = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.unattended === true : false));
  const heading = title ?? t(topicOf ? "topic.new" : "app.newSession");
  return (
    <TopBar>
      {!selectedId && !topicOf ? <><h1 className="sr-only">{heading}</h1><span className="flex-1" /></> : (
        <div className="glass -ml-2 flex h-11.5 min-w-0 flex-1 items-center gap-2.5 rounded-full pr-4 pl-1.5">
          {selectedId ? agent ? <AgentMark id={selectedId} size="34px" /> : <TaskAvatar id={selectedId} size="34px" /> : <TaskAvatar id={topicOf!} size="34px" />}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-w-0 items-center gap-2">
              {topicOf && <MainLink id={topicOf} />}
              <h1 title={title} className="min-w-0 truncate text-title leading-tight font-semibold">{heading}</h1>
              {selectedId && <MirrorPill sessionId={selectedId} />}
              {unattended && <Pill className="border-status-waiting text-status-waiting"><ShieldCheckIcon />{t("app.unattended")}</Pill>}
            </div>
            {selectedId && <div className="flex min-w-0 items-center overflow-hidden text-meta leading-tight text-fg-muted"><Place id={selectedId} />{runtime && <span className="min-w-0 shrink-[99] truncate whitespace-pre"> · {runtime}</span>}</div>}
          </div>
        </div>
      )}
      <div className={cn("glass no-drag flex shrink-0 items-center gap-0.5 rounded-full empty:hidden [&_button]:h-8 [&_button]:min-w-8", selectedId && "h-11.5 px-1.75")}>
        {selectedId && canOpen && (
          <Button variant="ghost" size="sm" aria-label={t("topic.open")} title={t("topic.open")} onClick={() => newTopic(selectedId)}>
            <ChatsIcon /><span className="hidden @min-[680px]:inline">{t("topic.open")}</span>
          </Button>
        )}
        {selectedId && <SessionSettings key={selectedId} sessionId={selectedId} />}
        {selectedId && <OverviewButton sessionId={selectedId} />}
        {selectedId && <BoardButton sessionId={selectedId} />}
        {panels && <PanelButton />}
      </div>
    </TopBar>
  );
}

/** 首页或打开的任务。总管设置页盖在对话上面，对话仍按原样排版，返回时滚动位置和输入框都不变。 */
function Task() {
  const selectedId = useApp((state) => state.selectedId);
  const settings = useApp((state) => state.page === "superAgent");
  const agent = useApp((state) => !!selectedId && isSuperAgent(state, selectedId));
  const host = useApp(composerHost);
  // 在设置页里解绑了总管插件，回到对话。
  useEffect(() => {
    if (settings && !agent) setPage(undefined);
  }, [settings, agent]);
  const covered = settings && agent;
  const behind = useLayout(({ panel }) => panel === "full");
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div inert={covered} className={cn("flex min-h-0 flex-1 flex-col", covered && "invisible")}>
        <DropArea>
          <Header />
          {/* 右侧边栏占满时盖住对话，看不见的内容不接按键和焦点。 */}
          <div inert={behind} className="flex min-h-0 flex-1 flex-col">
            {selectedId ? <TaskView sessionId={selectedId} /> : <Home />}
          </div>
        </DropArea>
      </div>
      {covered && <SuperAgentPage key={selectedId} id={selectedId!} host={host} />}
    </div>
  );
}

function Main() {
  const page = useApp((state) => state.page);
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      {page === "plugins" ? <PluginsPage /> : page === "settings" ? <SettingsPage /> : page && page !== "superAgent" ? <PluginPageView key={page} page={page} /> : <Task />}
    </main>
  );
}

/** 悬浮在左侧的面板：图标栏，加上侧栏或设置的分类。 */
function LeftPanel() {
  const open = useLeftOpen();
  const settings = useApp((state) => state.page === "settings");
  const sliding = useShell((state) => state.sliding && !state.dragging);
  return (
    <div
      className={cn(
        "relative my-2 ml-2 flex shrink-0 overflow-hidden rounded-xl bg-sidebar shadow-2", open ? "w-[calc(var(--side)-8px)]" : "w-13",
        // 只剩图标栏时从 macOS 的窗口按钮下面开始，图标的位置不变。
        !open && isMac && "mt-13.5", sliding && "transition-[width,margin] duration-slow",
      )}
    >
      <Rail />
      {/* 侧栏一直挂着，从设置返回时滚动位置不变。 */}
      <div className={settings ? "hidden" : "contents"}><Sidebar /></div>
      {settings && <SettingsNav />}
    </div>
  );
}

/** 只有它订阅侧栏宽度，拖动时里面的组件不重渲染。首页和任务页露出背景，其他页是纯色底。 */
function Frame({ children }: { children: ReactNode }) {
  const width = useShell((state) => state.width);
  const full = useApp((state) => !!state.page);
  return (
    <div
      className={cn("relative flex h-full overflow-hidden", full ? "bg-app" : "wall")}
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
      <LeftPanel />
      <Main />
      <SidePanel />
      {/* 可点的区域要排在拖动窗口的区域之后，否则点击会被当成拖窗口。 */}
      <WindowTools />
      <ResizeHandle />
      <ConnectHostDialog />
      <AddHostDialog />
      <DisplayDialog />
      <SidebarDialogs />
      <RemoveHostDialog />
      <RemoveProjectDialog />
      <DirectoryDialog />
      <NewAgentDialog />
      <CommandPalette />
      <HistoryDialog />
      <Lightbox />
    </Frame>
  );
}
