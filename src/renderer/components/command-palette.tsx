// ⌘K 命令面板：找任务、项目，或者执行一个操作。
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { Blocks, FolderPlus, LayoutList, PanelLeft, Search, Settings, SquarePen, SunMoon, Waypoints, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import { t, useT } from "@/i18n";
import { matches, searchTasks, type PaletteTask } from "@/lib/palette";
import { shortcut } from "@/lib/shortcuts";
import { addProject, newDraft, selectSession, setPage } from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { toggleOverview, toggleSidebar, useShell } from "@/state/shell";
import { canAddProject, isScratch, selectRowStatus, sessionRuntimeLabel, useApp, type AppState } from "@/state/store";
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

const tasksOf = (state: AppState): PaletteTask[] => state.sessionOrder.map((id) => {
  const session = state.sessions[id]?.session;
  const project = state.projects.find((item) => item.id === session?.projectId);
  return {
    id, title: session?.title || t("common.unnamedSession"), status: selectRowStatus(state, id),
    project: !project || isScratch(project) ? t("sessions.noProject") : project.name,
  };
});

function useActions(): Action[] {
  const agent = useSuperAgent();
  const theme = useTheme((state) => state.theme);
  const hasTask = useApp((state) => state.selectedId !== null && !state.page);
  const plugins = useApp((state) => state.features.plugins);
  const canAdd = useApp(canAddProject);
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  return [
    { id: "new", title: t("app.newSession"), icon: SquarePen, keys: shortcut("N"), run: () => newDraft() },
    ...(canAdd ? [{ id: "project", title: t("project.add"), icon: FolderPlus, run: () => void addProject() }] : []),
    ...(agent && agent.status !== "starting" ? [{ id: "agent", title: superAgentLabel(agent), icon: Waypoints, run: () => void openSuperAgent(agent) }] : []),
    ...(hasTask ? [{ id: "overview", title: t("overview.title"), icon: LayoutList, keys: shortcut("⇧O"), run: toggleOverview }] : []),
    { id: "sidebar", title: t("palette.toggleSidebar"), icon: PanelLeft, keys: shortcut("B"), run: toggleSidebar },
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
  const agent = useApp((state) => {
    const slice = state.sessions[id];
    return slice ? sessionRuntimeLabel(state, slice.session?.runtimeId, currentPeer(slice)) : "";
  });
  return <HarnessMark name={agent} className="size-4 shrink-0 text-fg-subtle" />;
}

function TaskStatus({ id }: { id: string }) {
  return <StatusSlot status={useApp((state) => selectRowStatus(state, id))} />;
}

function Hint({ keys, children }: { keys: string[]; children: ReactNode }) {
  return <span className="flex items-center gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}<span className="ml-0.5">{children}</span></span>;
}

function Palette({ close }: { close(): void }) {
  useT();
  const [query, setQuery] = useState("");
  // 打开时取一次，任务状态变化时列表不会在选择途中换位置。
  const [tasks] = useState(() => tasksOf(useApp.getState()));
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
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
        <Search aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <Autocomplete.Input
          aria-label={t("palette.title")} placeholder={t("palette.placeholder")}
          className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-subtle"
        />
      </div>
      <Autocomplete.Empty className="py-7 text-center text-fg-subtle empty:hidden">{groups.length === 0 && t("palette.empty")}</Autocomplete.Empty>
      <Autocomplete.List className="max-h-[min(420px,50vh)] scroll-py-1.5 overflow-y-auto p-1.5 empty:hidden">
        {(group: (typeof groups)[number]) => (
          <Autocomplete.Group key={group.label} items={group.items}>
            <Autocomplete.GroupLabel className="px-2.5 pt-2 pb-1 text-[11.5px] text-fg-subtle">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(item: Item) => (
                <Autocomplete.Item
                  key={item.id} value={item} onClick={() => choose(item)}
                  className="flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5 text-fg-body outline-none data-highlighted:bg-hover data-highlighted:text-fg"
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
      <div className="flex h-9.5 items-center gap-3.5 border-t border-line px-3.5 text-xs text-fg-subtle">
        <Hint keys={["↑", "↓"]}>{t("palette.hintSelect")}</Hint>
        <Hint keys={["↵"]}>{t("palette.hintOpen")}</Hint>
        <Hint keys={["Esc"]}>{t("palette.hintClose")}</Hint>
      </div>
    </Autocomplete.Root>
  );
}

export function CommandPalette() {
  useT();
  const open = useShell((state) => state.palette);
  const setOpen = (palette: boolean) => useShell.setState({ palette });
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          aria-label={t("palette.title")}
          className="no-drag fixed top-[min(12vh,96px)] left-1/2 z-50 w-[min(600px,calc(100vw-40px))] -translate-x-1/2 overflow-hidden rounded-2xl bg-raised shadow-popover outline-none transition-[opacity,transform] data-[ending-style]:-translate-y-1.5 data-[ending-style]:scale-98 data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1.5 data-[starting-style]:scale-98 data-[starting-style]:opacity-0"
        >
          <Palette close={() => setOpen(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
