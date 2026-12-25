// ⌘K 命令面板：找对话、项目和已归档的对话，或者执行一个操作。
import { Autocomplete } from "@base-ui/react/autocomplete";
import {
  CircleHalfIcon, FolderPlusIcon, GearSixIcon, ListDashesIcon, NotePencilIcon, PuzzlePieceIcon, SidebarSimpleIcon, TreeStructureIcon,
  type Icon as IconType,
} from "@phosphor-icons/react";
import type { Session } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Kbd } from "@/components/ui/kbd";
import { Pill } from "@/components/ui/pill";
import { HostPlace, ProjectIcon } from "@/components/ui/place-icons";
import { SearchDialog, SearchEmpty, SearchField, SearchHints, searchItem, searchList } from "@/components/ui/search-dialog";
import { t, useT } from "@/i18n";
import { matches, searchProjects, searchTasks, type PaletteProject, type PaletteTask } from "@/lib/palette";
import { shortcut } from "@/lib/shortcuts";
import { listArchived, pickProject, newDraft, openSession, selectSession, setPage } from "@/state/actions";
import { togglePanels, toggleSidebar } from "@/state/layout";
import { shownHostIds, toggleOverview, useShell, useShownHosts } from "@/state/shell";
import { belongsTo, composerHost, canAddProject, isFullPage, isScratch, LOCAL_HOST, selectRowStatus, titleOf, useApp, type AppState } from "@/state/store";
import { changeTheme, useTheme } from "@/theme";
import { TaskMark } from "./project-avatar";
import { StatusSlot } from "./sidebar/status-slot";
import { openSuperAgent, superAgentLabel, useSuperAgent } from "./use-super-agent";

interface Action {
  id: string;
  title: string;
  icon: IconType;
  keys?: string;
  run(): void;
}
/** 已归档的对话不在侧栏里，打开后可以恢复。 */
interface ArchivedTask extends PaletteTask {
  archived: true;
}
type Item = PaletteTask | ArchivedTask | PaletteProject | Action;

const tasksOf = (state: AppState, shown: string[]): PaletteTask[] => state.sessionOrder.filter((id) => shown.includes(state.sessions[id]?.hostId ?? "")).map((id) => {
  return { id, title: titleOf(state.sessions[id]?.session), status: selectRowStatus(state, id), project: belongsTo(state, id) };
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
    { id: "new", title: t("app.newSession"), icon: NotePencilIcon, keys: shortcut("N"), run: () => newDraft() },
    ...(canAdd ? [{ id: "project", title: t("project.add"), icon: FolderPlusIcon, run: () => void pickProject() }] : []),
    ...(agent && agent.status !== "starting" ? [{ id: "agent", title: superAgentLabel(agent), icon: TreeStructureIcon, run: () => void openSuperAgent(agent) }] : []),
    ...(hasTask ? [{ id: "overview", title: t("overview.title"), icon: ListDashesIcon, keys: shortcut("⇧O"), run: toggleOverview }] : []),
    ...(full ? [] : [{ id: "sidebar", title: t("palette.toggleSidebar"), icon: SidebarSimpleIcon, keys: shortcut("B"), run: toggleSidebar }]),
    ...(panels && !onPage ? [{ id: "panels", title: t("panels.title"), icon: SidebarSimpleIcon, keys: shortcut("\\"), run: togglePanels }] : []),
    // 只有一套深浅的主题不能切换。
    ...(!theme || (theme.light && theme.dark) ? [{
      id: "theme", title: t(dark ? "palette.toLight" : "palette.toDark"), icon: CircleHalfIcon,
      run: () => void changeTheme({ appearance: dark ? "light" : "dark" }),
    }] : []),
    ...(plugins ? [{ id: "plugins", title: t("pages.plugins"), icon: PuzzlePieceIcon, run: () => setPage("plugins") }] : []),
    { id: "settings", title: t("app.settings"), icon: GearSixIcon, keys: shortcut(","), run: () => setPage("settings") },
  ];
}

/** 能在里面新建对话的项目，离线电脑上的不列。 */
const projectsOf = (state: AppState, shown: string[]): PaletteProject[] => shown.flatMap((hostId) => {
  const { connection, projects } = state.hosts[hostId]!;
  return connection.status !== "open" ? [] : projects.filter((project) => !isScratch(project))
    .map(({ id, name, path }) => ({ id: `${hostId}/${id}`, title: name, path, projectId: id, hostId }));
});

function ProjectRow({ item }: { item: PaletteProject }) {
  const project = useApp((state) => state.hosts[item.hostId]?.projects.find(({ id }) => id === item.projectId));
  const host = useApp((state) => state.hosts[item.hostId]?.name ?? "");
  const several = useShownHosts().length > 1;
  return (
    <>
      <ProjectIcon project={project} className="size-icon-toolbar shrink-0 text-fg-muted" />
      <span className="max-w-1/2 shrink-0 truncate">{item.title}</span>
      <span className="min-w-0 flex-1 truncate text-meta text-fg-subtle">{item.path}</span>
      {several && <Pill className="max-w-40 shrink-0"><HostPlace hostId={item.hostId} name={host} rest="" /></Pill>}
    </>
  );
}

function TaskStatus({ id }: { id: string }) {
  return <StatusSlot status={useApp((state) => selectRowStatus(state, id))} />;
}

function Palette({ close }: { close(): void }) {
  useT();
  const [query, setQuery] = useState("");
  // 打开时取一次，任务状态变化时列表不会在选择途中换位置。
  const [tasks] = useState(() => tasksOf(useApp.getState(), shownHostIds(useApp.getState().hosts)));
  const [projects] = useState(() => projectsOf(useApp.getState(), shownHostIds(useApp.getState().hosts)));
  // 开始输入才去读已归档的。
  const typed = !!query.trim();
  const [archived, setArchived] = useState<ArchivedTask[]>();
  useEffect(() => {
    if (!typed) return;
    void listArchived().then((list) => {
      const state = useApp.getState();
      const shown = shownHostIds(state.hosts);
      const recent = (session: Session) => session.updatedAt ?? session.createdAt ?? 0;
      setArchived(list.filter(({ id }) => shown.includes(state.sessions[id]?.hostId ?? "")).toSorted((a, b) => recent(b) - recent(a))
        .map((session) => ({ id: session.id, title: titleOf(session), project: belongsTo(state, session.id), status: "idle", archived: true })));
    });
  }, [typed]);
  const actions = useActions().filter((action) => matches(query, action.title));
  const groups = [
    { label: t(typed ? "palette.tasks" : "palette.recent"), items: searchTasks(tasks, query) as Item[] },
    { label: t("palette.projects"), items: searchProjects(projects, query) as Item[] },
    { label: t("palette.actions"), items: actions as Item[] },
    // 晚一步才读到，放在最后，不会把正选中的一项挤走。
    { label: t("archived.title"), items: (typed ? searchTasks(archived ?? [], query).slice(0, 6) : []) as Item[] },
  ].filter((group) => group.items.length > 0);
  const choose = (item: Item) => {
    close();
    if ("run" in item) item.run();
    else if ("projectId" in item) newDraft({ hostId: item.hostId, projectId: item.projectId });
    else if ("archived" in item) openSession(item.id);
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
      <SearchEmpty show={groups.length === 0 && archived !== undefined} hint={t("palette.nothing")} />
      <Autocomplete.List className={searchList}>
        {(group: (typeof groups)[number]) => (
          <Autocomplete.Group key={group.label} items={group.items}>
            <Autocomplete.GroupLabel className="px-2.5 pt-2 pb-1 text-meta text-fg-subtle">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(item: Item) => (
                <Autocomplete.Item
                  key={item.id} value={item} onClick={() => choose(item)}
                  className={searchItem}
                >
                  {"projectId" in item ? <ProjectRow item={item} /> : (
                    <>
                      {"run" in item ? <item.icon aria-hidden className="size-icon-toolbar shrink-0 text-fg-muted" /> : <TaskMark id={item.id} />}
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      {"run" in item ? item.keys && <Kbd>{item.keys}</Kbd> : (
                        <>
                          <span className="max-w-40 shrink-0 truncate text-meta text-fg-subtle">{item.project}</span>
                          {"archived" in item ? <Pill className="shrink-0">{t("archived.title")}</Pill> : <TaskStatus id={item.id} />}
                        </>
                      )}
                    </>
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
