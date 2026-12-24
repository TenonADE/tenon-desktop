import { ChevronRight, MessageSquarePlus, MessageSquareText, ShieldCheck } from "lucide-react";
import { useEffect, type CSSProperties, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { superAgent } from "@/lib/plugins";
import { newTopic, openSession, setPage } from "@/state/actions";
import { SIDEBAR, useShell, useSidebarOpen } from "@/state/shell";
import { composerHost, isSuperAgent, sessionRuntimeLabel, titleOf, useApp, useSessionAvatar } from "@/state/store";
import { DropArea } from "./composer/attachments";
import { CommandPalette } from "./command-palette";
import { DisplayDialog } from "./computers/display-dialog";
import { AddHostDialog, RemoveHostDialog, RemoveProjectDialog } from "./computers/host-dialogs";
import { DirectoryDialog } from "./computers/directory-dialog";
import { ConnectHostDialog } from "./connect-host-dialog";
import { DomoAvatar } from "./domo-avatar";
import { HistoryDialog } from "./history-dialog";
import { Home } from "./home";
import { Lightbox } from "./lightbox";
import { MirrorPill } from "./mirror-pill";
import { OverviewButton } from "./overview/overview-button";
import { BoardButton } from "./panels/board-button";
import { PanelButton } from "./panels/panel-button";
import { PluginPageView } from "./panels/plugin-page";
import { SidePanel } from "./panels/side-panel";
import { PluginsPage } from "./plugins/list";
import { Rail } from "./rail";
import { SessionSettings } from "./settings/session-settings";
import { SettingsPage } from "./settings/settings-page";
import { SuperAgentPage } from "./settings/super-agent-page";
import { MAIN_SPACE, ResizeHandle } from "./sidebar/resize-handle";
import { useAgentStatus } from "./sidebar/agents";
import { SidebarDialogs } from "./sidebar/dialogs";
import { useNeeds } from "./sidebar/needs-you";
import { Sidebar } from "./sidebar/sidebar";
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
        className="no-drag max-w-2/5 min-w-0 shrink truncate rounded-sm text-[13px] text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        {name}
      </button>
      <ChevronRight aria-hidden className="-mx-1 size-3.5 shrink-0 text-fg-subtle" />
    </>
  );
}

/** 标题前的头像，状态和侧栏里那一行相同，下级任务的状态不算。 */
function AgentMark({ id }: { id: string }) {
  const avatar = useSessionAvatar(id);
  const { rows } = useNeeds();
  const note = rows.find((row) => row.id === id)?.note;
  const { mood } = useAgentStatus(id, note);
  return <DomoAvatar {...avatar} id={id} mood={mood} size={22} />;
}

function Header() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? titleOf(state.sessions[selectedId]?.session) : undefined));
  const agent = useApp((state) => selectedId ? isSuperAgent(state, selectedId) : !!superAgent(state.draft.plugins, composerHost(state).plugins));
  const topicOf = useApp((state) => selectedId ? state.sessions[selectedId]?.session?.topicOf : state.draft.topic?.mainId);
  const canOpen = useApp((state) => agent && composerHost(state).connection.status === "open" && composerHost(state).features.topics);
  const runtime = useApp((state) => selectedId ? sessionRuntimeLabel(state, selectedId) : undefined);
  const panels = useApp((state) => composerHost(state).features.plugins);
  const unattended = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.unattended === true : false));
  const heading = title ?? t(topicOf ? "topic.new" : agent ? "app.newSuperAgent" : "app.newSession");
  return (
    <TopBar>
      {/* 首页自己有大标题，顶栏只留给读屏。 */}
      {topicOf && <MainLink id={topicOf} />}
      {selectedId && agent && <AgentMark id={selectedId} />}
      <h1 title={title} className={selectedId || topicOf ? "min-w-0 truncate text-[13px] font-medium" : "sr-only"}>{heading}</h1>
      {topicOf && selectedId && <Pill><MessageSquareText />{t("topic.pill")}</Pill>}
      {selectedId && agent && <Pill>{t("app.superAgent")}</Pill>}
      {runtime && <Pill>{runtime}</Pill>}
      {selectedId && <MirrorPill sessionId={selectedId} />}
      {unattended && (
        <Pill className="border-status-waiting text-status-waiting"><ShieldCheck />{t("app.unattended")}</Pill>
      )}
      <div className="no-drag ml-auto flex shrink-0 items-center gap-1">
        {selectedId && canOpen && <Button size="sm" onClick={() => newTopic(selectedId)}><MessageSquarePlus />{t("topic.open")}</Button>}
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
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div inert={covered} className={cn("flex min-h-0 flex-1 flex-col", covered && "invisible")}>
        <DropArea>
          <Header />
          {selectedId ? <TaskView sessionId={selectedId} /> : <Home />}
        </DropArea>
      </div>
      {covered && <SuperAgentPage key={selectedId} id={selectedId!} host={host} />}
    </div>
  );
}

function Main() {
  const page = useApp((state) => state.page);
  const open = useSidebarOpen();
  const sliding = useShell((state) => state.sliding && !state.dragging);
  return (
    <main
      className={cn(
        "my-2 mr-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-app",
        sliding && "transition-[margin-left] duration-slow", !open && "ml-2",
      )}
    >
      {page === "plugins" ? <PluginsPage /> : page === "settings" ? <SettingsPage /> : page && page !== "superAgent" ? <PluginPageView key={page} page={page} /> : <Task />}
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
      <CommandPalette />
      <HistoryDialog />
      <Lightbox />
    </Frame>
  );
}
