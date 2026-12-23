// ⌘K 命令面板：找任务、项目，或者执行一个操作。
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Blocks, FolderPlus, LayoutList, PanelLeft, PanelRight, Settings, SquarePen, SunMoon, Waypoints, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Kbd } from "@/components/ui/kbd";
import { SearchDialog, SearchEmpty, SearchField, SearchHints, searchItem, searchList } from "@/components/ui/search-dialog";
import { t, useT } from "@/i18n";
import { matches, searchTasks, type PaletteTask } from "@/lib/palette";
import { shortcut } from "@/lib/shortcuts";
import { pickProject, newDraft, selectSession, setPage } from "@/state/actions";
import { togglePanels } from "@/state/panels";
import { shownHostIds, toggleOverview, toggleSidebar, useShell, useShownHosts } from "@/state/shell";
import { composerHost, sessionProject, canAddProject, isFullPage, isScratch, LOCAL_HOST, selectRowStatus, sessionRuntimeLabel, useApp, type AppState } from "@/state/store";
import { changeTheme, useTheme } from "@/theme";
import { HarnessMark } from "./harness-mark";
import { StatusSlot } from "./sidebar/status-slot";
import { openSuperAgent, superAgentLabel, useSuperAgent } from "./use-super-agent";

interface Action {
  id: string;
  title: string;
  icon: LucideIcon;
  keys?: string;
  run(): void;
}
type Item = PaletteTask | Action;

const tasksOf = (state: AppState, shown: string[]): PaletteTask[] => state.sessionOrder.filter((id) => shown.includes(state.sessions[id]?.hostId ?? "")).map((id) => {
  const session = state.sessions[id]?.session;
  const project = sessionProject(state, id);
  return {
    id, title: session?.title || t("common.unnamedSession"), status: selectRowStatus(state, id),
    project: !project || isScratch(project) ? t("sessions.noProject") : project.name,
  };
});

function useActions(): Action[] {
  const agent = useSuperAgent();
  const shown = useShownHosts();
  const theme = useTheme((state) => state.theme);
  const hasTask = useApp((state) => state.selectedId !== null && !state.page);
  const panels = useApp((state) => composerHost(state).features.plugins);
  const plugins = useApp((state) => shown.some((id) => state.hosts[id]?.features.plugins));
  const onPage = useApp((state) => !!state.page);
  const full = useApp(isFullPage);
  const canAdd = useApp(canAddProject) && shown.includes(LOCAL_HOST);
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  return [
    { id: "new", title: t("app.newSession"), icon: SquarePen, keys: shortcut("N"), run: () => newDraft() },
    ...(canAdd ? [{ id: "project", title: t("project.add"), icon: FolderPlus, run: () => void pickProject() }] : []),
    ...(agent && agent.status !== "starting" ? [{ id: "agent", title: superAgentLabel(agent), icon: Waypoints, run: () => void openSuperAgent(agent) }] : []),
    ...(hasTask ? [{ id: "overview", title: t("overview.title"), icon: LayoutList, keys: shortcut("⇧O"), run: toggleOverview }] : []),
    ...(full ? [] : [{ id: "sidebar", title: t("palette.toggleSidebar"), icon: PanelLeft, keys: shortcut("B"), run: toggleSidebar }]),
    ...(panels && !onPage ? [{ id: "panels", title: t("panels.title"), icon: PanelRight, keys: shortcut("\\"), run: togglePanels }] : []),
    // 只有一套深浅的主题不能切换。
    ...(!theme || (theme.light && theme.dark) ? [{
      id: "theme", title: t(dark ? "palette.toLight" : "palette.toDark"), icon: SunMoon,
      run: () => void changeTheme({ appearance: dark ? "light" : "dark" }),
    }] : []),
    ...(plugins ? [{ id: "plugins", title: t("pages.plugins"), icon: Blocks, run: () => setPage("plugins") }] : []),
    { id: "settings", title: t("app.settings"), icon: Settings, keys: shortcut(","), run: () => setPage("settings") },
  ];
}

function TaskMark({ id }: { id: string }) {
  const agent = useApp((state) => sessionRuntimeLabel(state, id));
  return <HarnessMark name={agent} className="size-4 shrink-0 text-fg-subtle" />;
}

function TaskStatus({ id }: { id: string }) {
  return <StatusSlot status={useApp((state) => selectRowStatus(state, id))} />;
}

function Palette({ close }: { close(): void }) {
  useT();
  const [query, setQuery] = useState("");
  // 打开时取一次，任务状态变化时列表不会在选择途中换位置。
  const [tasks] = useState(() => tasksOf(useApp.getState(), shownHostIds(useApp.getState().hosts)));
  const actions = useActions().filter((action) => matches(query, action.title));
  const groups = [
    { label: t(query.trim() ? "palette.tasks" : "palette.recent"), items: searchTasks(tasks, query) as Item[] },
    { label: t("palette.actions"), items: actions as Item[] },
  ].filter((group) => group.items.length > 0);
  const choose = (item: Item) => {
    close();
    if ("run" in item) item.run();
    else selectSession(item.id);
  };
  return (
    <Autocomplete.Root
      open inline items={groups} filter={null} autoHighlight="always" keepHighlight
      itemToStringValue={(item: Item) => item.title}
      value={query}
      onValueChange={(value, details) => { if (details.reason !== "item-press") setQuery(value); }}
    >
      <SearchField label={t("palette.title")} placeholder={t("palette.placeholder")} />
      <SearchEmpty show={groups.length === 0} />
      <Autocomplete.List className={searchList}>
        {(group: (typeof groups)[number]) => (
          <Autocomplete.Group key={group.label} items={group.items}>
            <Autocomplete.GroupLabel className="px-2.5 pt-2 pb-1 text-[11.5px] text-fg-subtle">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(item: Item) => (
                <Autocomplete.Item
                  key={item.id} value={item} onClick={() => choose(item)}
                  className={searchItem}
                >
                  {"run" in item ? <item.icon aria-hidden className="size-4 shrink-0 text-fg-muted" /> : <TaskMark id={item.id} />}
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  {"run" in item ? item.keys && <Kbd>{item.keys}</Kbd> : (
                    <><span className="max-w-40 shrink-0 truncate text-xs text-fg-subtle">{item.project}</span><TaskStatus id={item.id} /></>
                  )}
                </Autocomplete.Item>
              )}
            </Autocomplete.Collection>
          </Autocomplete.Group>
        )}
      </Autocomplete.List>
      <SearchHints />
    </Autocomplete.Root>
  );
}

export function CommandPalette() {
  useT();
  const open = useShell((state) => state.palette);
  const setOpen = (palette: boolean) => useShell.setState({ palette });
  return (
    <SearchDialog label={t("palette.title")} open={open} onOpenChange={setOpen}>
      <Palette close={() => setOpen(false)} />
    </SearchDialog>
  );
}
