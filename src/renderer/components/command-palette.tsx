// ⌘K 命令面板：找对话、项目和已归档的对话，或者执行一个操作。
import { Autocomplete } from "@base-ui/react/autocomplete";
import {
  CaretDownIcon, CircleHalfIcon, FolderPlusIcon, GearSixIcon, ListDashesIcon, NotePencilIcon, PuzzlePieceIcon, SidebarSimpleIcon, TreeStructureIcon,
  type Icon as IconType,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Kbd } from "@/components/ui/kbd";
import { Pill } from "@/components/ui/pill";
import { HostPlace, ProjectIcon } from "@/components/ui/place-icons";
import { SearchDialog, SearchEmpty, SearchField, SearchHints, SearchMissing, searchItem, searchList } from "@/components/ui/search-dialog";
import { t, useT } from "@/i18n";
import { matches, pageGroups, searchProjects, searchTasks, type MoreRow, type PaletteProject, type PaletteTask, type ResultGroup } from "@/lib/palette";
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
  updatedAt: number;
}
type Found = PaletteTask | ArchivedTask | PaletteProject | Action;
type Item = Found | MoreRow;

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
  const host = state.hosts[hostId];
  return host?.connection.status !== "open" ? [] : host.projects.filter((project) => !isScratch(project))
    .map(({ id, name, path }) => ({ id: `${hostId}/${id}`, title: name, path, projectId: id, hostId }));
});

/** 后读到的接在后面，已有的保持原样，正选中的一项不会变。 */
const merge = <T extends { id: string }>(old: T[], next: T[]) => {
  const fresh = next.filter(({ id }) => !old.some((item) => item.id === id));
  return fresh.length ? [...old, ...fresh] : old;
};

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
  const [pages, setPages] = useState<Record<string, number>>({});
  const shown = useShownHosts();
  // 打开时取一次，任务状态变化时列表不会在选择途中换位置。之后只补上刚连上的电脑读到的。
  const [tasks, setTasks] = useState(() => tasksOf(useApp.getState(), shown));
  const [projects, setProjects] = useState(() => projectsOf(useApp.getState(), shown));
  const online = useApp(useShallow((state) => shown.filter((id) => state.hosts[id]?.connection.status === "open")));
  useEffect(() => useApp.subscribe((state, before) => {
    if (state.sessionOrder !== before.sessionOrder) setTasks((old) => merge(old, tasksOf(state, shownHostIds(state.hosts))));
    if (state.hosts !== before.hosts) setProjects((old) => merge(old, projectsOf(state, shownHostIds(state.hosts))));
  }), []);
  // 开始输入才去读已归档的，又有电脑连上时重读。
  const typed = !!query.trim();
  const [archived, setArchived] = useState<ArchivedTask[]>();
  useEffect(() => {
    if (!typed) return;
    void listArchived().then((list) => {
      const state = useApp.getState();
      const found = list.filter(({ id }) => online.includes(state.sessions[id]?.hostId ?? "")).map((session): ArchivedTask => ({
        id: session.id, title: titleOf(session), project: belongsTo(state, session.id), status: "idle", archived: true, updatedAt: session.updatedAt ?? session.createdAt ?? 0,
      }));
      setArchived((old = []) => merge(old, found).toSorted((a, b) => b.updatedAt - a.updatedAt));
    });
  }, [typed, online]);
  const actions = useActions().filter((action) => matches(query, action.title));
  const results: ResultGroup<Found>[] = [
    { id: "tasks", label: t(typed ? "palette.tasks" : "palette.recent"), items: searchTasks(tasks, query), limit: 20 },
    { id: "projects", label: t("palette.projects"), items: searchProjects(projects, query), limit: 6 },
    { id: "actions", label: t("palette.actions"), items: actions, limit: 20 },
    // 晚一步才读到，放在最后，不会把正选中的一项挤走。
    { id: "archived", label: t("archived.title"), items: typed ? searchTasks((archived ?? []).filter(({ id }) => !tasks.some((task) => task.id === id)), query) : [], limit: 6 },
  ];
  const groups = pageGroups(results, pages);
  const choose = (item: Item) => {
    if ("more" in item) return setPages((old) => ({ ...old, [item.more]: (old[item.more] ?? 0) + 1 }));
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
      onValueChange={(value, details) => {
        if (details.reason === "item-press") return;
        setQuery(value);
        setPages({});
      }}
    >
      <SearchField label={t("palette.title")} placeholder={t("palette.placeholder")} />
      <SearchEmpty show={groups.length === 0 && archived !== undefined} hint={t("palette.nothing")} />
      <Autocomplete.List className={searchList}>
        {(group: (typeof groups)[number]) => (
          <Autocomplete.Group key={group.id} items={group.items}>
            <Autocomplete.GroupLabel className="px-2.5 pt-2 pb-1 text-meta text-fg-subtle">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(item: Item) => (
                <Autocomplete.Item
                  key={item.id} value={item} onClick={() => choose(item)}
                  className={searchItem}
                >
                  {"more" in item ? (
                    <><CaretDownIcon aria-hidden className="size-icon-toolbar shrink-0 p-0.5 text-fg-subtle" /><span className="text-fg-muted">{t("sidebar.showMore", { count: item.count })}</span></>
                  ) : "projectId" in item ? <ProjectRow item={item} /> : (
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
      {typed && <SearchMissing hostIds={shown.filter((id) => !online.includes(id))} />}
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
