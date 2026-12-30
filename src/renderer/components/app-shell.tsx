import { CaretRightIcon, ChatPlusIcon, SlidersIcon } from "@/components/ui/icons.gen";
import { useEffect, type CSSProperties, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/shortcuts";
import { newTopic, openSession, openSuperAgentSettings, setPage } from "@/state/actions";
import { useLayout, useLeftOpen } from "@/state/layout";
import { returnToParent } from "@/state/navigation";
import { boardOf } from "@/state/panels";
import { MAIN_SPACE, SIDEBAR, useShell } from "@/state/shell";
import { composerHost, isSuperAgent, sessionRuntimeLabel, sessionTitle, useApp } from "@/state/store";
import { DropArea } from "./composer/attachments";
import { CommandPalette } from "./command-palette";
import { DisplayDialog } from "./computers/display-dialog";
import { InviteDialog } from "./computers/invitation";
import { AddHostDialog, RemoveHostDialog, RemoveProjectDialog } from "./computers/host-dialogs";
import { DirectoryDialog } from "./computers/directory-dialog";
import { ConnectHostDialog } from "./connect-host-dialog";
import { FeedbackDialog } from "./feedback-dialog";
import { HistoryDialog } from "./history-dialog";
import { ImportDialog } from "./import-dialog";
import { Home } from "./home";
import { Lightbox } from "./lightbox";
import { RemotePill } from "./remote-pill";
import { NewAgentDialog } from "./new-agent-dialog";
import { OverviewButton } from "./overview/overview-button";
import { PlanButton } from "./overview/plan-button";
import { BoardButton } from "./panels/board-button";
import { PanelButton } from "./panels/panel-button";
import { ArtifactsPage } from "./panels/artifacts-page";
import { PluginPageView } from "./panels/plugin-page";
import { SidePanel } from "./panels/side-panel";
import { PluginsPage } from "./plugins/list";
import { TaskAvatar } from "./project-avatar";
import { Rail } from "./rail";
import { SettingsNav, SettingsPage } from "./settings/settings-page";
import { SuperAgentPage } from "./settings/super-agent-page";
import { ResizeHandle } from "./sidebar/resize-handle";
import { AgentMark } from "./sidebar/agents";
import { SidebarDialogs } from "./sidebar/dialogs";
import { Sidebar } from "./sidebar/sidebar";
import { Dot, usePlaceOf } from "./sidebar/tall-task";
import { WindowTools } from "./sidebar/toolbar";
import { TaskView } from "./task-view";
import { TopBar } from "./top-bar";
import { useShortcuts } from "./use-shortcuts";

/** 话题或原生子 Agent 所属的上级对话。 */
function MainLink({ id, detail }: { id: string; detail?: boolean }) {
  const name = useApp((state) => sessionTitle(state, id));
  const hostId = useApp((state) => composerHost(state).id);
  return (
    <>
      <button
        type="button" title={name} onClick={() => detail ? returnToParent(id, hostId) : openSession(id, hostId)}
        className={cn("no-drag max-w-2/5 min-w-12 shrink-[99] truncate rounded-sm text-ui text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus", !detail && "@max-[420px]:hidden")}
      >
        {name}
      </button>
      <CaretRightIcon aria-hidden className={cn("-mx-1 size-icon shrink-0 text-fg-subtle", !detail && "@max-[420px]:hidden")} />
    </>
  );
}

/** 标题下面的项目、分支、电脑和 Agent。放不下的项折到看不见的下一行，从后往前整项隐藏，项目名留到最后。 */
function Where({ id }: { id: string }) {
  const [project, branch, host, hostId] = usePlaceOf(id);
  const runtime = useApp((state) => sessionRuntimeLabel(state, id));
  const item = "flex h-[1lh] max-w-full items-center";
  return (
    <div title={[project, branch, host, runtime].filter(Boolean).join(" · ")} className="flex h-[1lh] flex-wrap overflow-hidden text-meta leading-tight text-fg-muted">
      <span className="max-w-full truncate">{project}</span>
      {branch && <span className={item}><Dot /><span className="max-w-40 truncate">{branch}</span></span>}
      <span className={item}>
        <Dot /><HostIcon hostId={hostId} glyph="size-glyph-small" className="mr-1 size-icon-sm text-meta" /><span className="max-w-40 truncate">{host}</span>
        <LocalMark hostId={hostId} className="ml-1" />
      </span>
      {runtime && <span className={item}><Dot />{runtime}</span>}
    </div>
  );
}

function Header() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? sessionTitle(state, selectedId) : undefined));
  const parent = useApp((state) => selectedId && state.sessions[selectedId]?.session?.parentSessionId);
  const agent = useApp((state) => !!selectedId && isSuperAgent(state, selectedId));
  const topicOf = useApp((state) => selectedId ? state.sessions[selectedId]?.session?.topicOf : state.draft.topic?.mainId);
  const canOpen = useApp((state) => agent && composerHost(state).connection.status === "open" && composerHost(state).features.topics);
  // Domo 的右侧边栏由任务面板的按钮开合。
  const panels = useApp((state) => composerHost(state).features.plugins && !(selectedId && boardOf(state, selectedId)));
  const blank = !selectedId && !topicOf;
  const heading = title ?? t(topicOf ? "topic.new" : "app.newSession");
  return (
    <TopBar>
      <div className={cn("flex min-w-0 flex-1 items-center gap-2", !blank && "tn-heading -ml-2 h-12 rounded-lg bg-card pr-2 pl-1.75 shadow-card")}>
        {blank ? <><h1 className="sr-only">{heading}</h1><span className="flex-1" /></> : (
          <div data-head className="flex min-w-0 flex-1 items-center gap-2.5 @max-[320px]:pl-2.5">
            {/* 右侧边栏并排、侧栏收起时最窄，头像让位给标题。 */}
            <span className="flex shrink-0 @max-[320px]:hidden">
              {selectedId && agent ? <AgentMark id={selectedId} size="var(--tn-size-avatar)" /> : <TaskAvatar id={selectedId ?? topicOf!} />}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-w-0 items-center gap-2">
                {topicOf && <MainLink id={topicOf} />}
                {parent && <MainLink id={parent} detail />}
                <h1 title={title} className="min-w-0 truncate text-title leading-[max(1.25em,20px)] font-semibold">{heading}</h1>
                {/* 名字占完后剩下的宽度，先给计划。放不下的整个折到下一行藏起来，before 占住第一行。 */}
                {selectedId && (
                  <div className="@container -ml-2 flex h-5 min-w-0 flex-1 flex-wrap overflow-hidden text-meta before:h-5 before:content-['']">
                    <PlanButton key={selectedId} sessionId={selectedId} />
                    <RemotePill sessionId={selectedId} />
                  </div>
                )}
              </div>
              {selectedId && <Where id={selectedId} />}
            </div>
          </div>
        )}
        <div className="no-drag flex shrink-0 items-center gap-0.5 empty:hidden [&_button]:h-8 [&_button]:min-w-8 [&_button>svg]:size-icon-nav">
          {selectedId && canOpen && (
            <Button variant="ghost" size="sm" aria-label={t("topic.open")} title={t("topic.open")} onClick={() => newTopic(selectedId)}>
              <ChatPlusIcon /><span className="hidden @min-[680px]:inline">{t("topic.open")}</span>
            </Button>
          )}
          {selectedId && agent && (
            <Tooltip content={t("agent.title")} side="bottom">
              <Button variant="ghost" size="icon" aria-label={t("agent.title")} onClick={() => openSuperAgentSettings(selectedId)}><SlidersIcon /></Button>
            </Tooltip>
          )}
          {selectedId && <OverviewButton sessionId={selectedId} />}
          {/* 最窄时右侧边栏一定开着，它自己有收起按钮。 */}
          {selectedId && <span className="contents @max-[320px]:hidden"><BoardButton sessionId={selectedId} /></span>}
          {panels && <span className="contents @max-[320px]:hidden"><PanelButton /></span>}
        </div>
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
  const home = useApp((state) => !state.page && !state.selectedId);
  return (
    <main className={cn("wall-joint flex min-w-0 flex-1 flex-col", home && "wall-home", !home && !page && "tn-conversation")}>
      {page === "artifacts" ? <ArtifactsPage /> : page === "plugins" ? <PluginsPage /> : page === "settings" ? <SettingsPage /> : page && page !== "superAgent" ? <PluginPageView key={page} page={page} /> : <Task />}
    </main>
  );
}

/** 左侧一列：图标栏，加上侧栏或设置的分类。直接在背景上，和主区之间只有一条线。 */
function LeftPanel() {
  const open = useLeftOpen();
  const settings = useApp((state) => state.page === "settings");
  const sliding = useShell((state) => state.sliding && !state.dragging);
  return (
    <div
      className={cn(
        "wall-column relative flex shrink-0 overflow-hidden border-r border-line-subtle bg-wall-side pb-2", open ? "w-(--side)" : "w-13",
        // 只剩图标栏时从 macOS 的窗口按钮下面开始，图标的位置不变。
        !open && isMac ? "pt-13.5" : "pt-2", sliding && "transition-[width,padding] duration-slow",
      )}
    >
      <Rail />
      {/* 侧栏一直挂着，从设置返回时滚动位置不变。 */}
      <div className={settings ? "hidden" : "contents"}><Sidebar /></div>
      {settings && <SettingsNav />}
    </div>
  );
}

/** 窗口统一绘制背景。只有它订阅侧栏宽度，拖动时里面的组件不重渲染。 */
function Frame({ children }: { children: ReactNode }) {
  const width = useShell((state) => state.width);
  return (
    <div
      className="wall relative flex h-full overflow-hidden"
      style={{ "--side": `clamp(${SIDEBAR.min}px, ${width}px, calc(100vw - ${MAIN_SPACE}px))` } as CSSProperties}
    >
      {children}
    </div>
  );
}

export function AppShell() {
  useShortcuts();
  const chat = useApp((state) => !state.page);
  return (
    <Frame>
      <div className="drag absolute inset-x-0 top-0 h-2" />
      <LeftPanel />
      <Main />
      <SidePanel />
      {/* 可点的区域要排在拖动窗口的区域之后，否则点击会被当成拖窗口。 */}
      {chat && <WindowTools />}
      <ResizeHandle />
      <ConnectHostDialog />
      <AddHostDialog />
      <InviteDialog />
      <DisplayDialog />
      <SidebarDialogs />
      <RemoveHostDialog />
      <RemoveProjectDialog />
      <DirectoryDialog />
      <NewAgentDialog />
      <CommandPalette />
      <HistoryDialog />
      <ImportDialog />
      <FeedbackDialog />
      <Lightbox />
    </Frame>
  );
}
