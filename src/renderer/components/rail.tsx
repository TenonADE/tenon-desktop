import type { PluginIcon } from "@tenonade/protocol";
import { CaretDownIcon, GearSixIcon, ListChecksIcon, NotePencilIcon, PuzzlePieceIcon, TreeStructureIcon, type Icon as IconType } from "@phosphor-icons/react";
import { useEffect, useRef, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Kbd } from "@/components/ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { FeedbackButton } from "@/designer/feedback";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { newDraft, selectSession, setPage } from "@/state/actions";
import { toggleSidebar, useLeftOpen, useSidebarOpen } from "@/state/layout";
import { shownHostIds, useShell, useShownHosts } from "@/state/shell";
import { isFullPage, parsePage, useApp, type AppState } from "@/state/store";
import { HostsMenu } from "./computers/hosts-menu";
import { PanelIcon } from "./panels/panel-icon";
import { pageTitle, pageView, pluginPages } from "./panels/plugin-page";
import { railButton } from "./rail-button";
import { useNeeds } from "./sidebar/needs-you";
import { openSuperAgent, superAgentLabel, useSuperAgent } from "./use-super-agent";

/** 只有图标，名称和快捷键悬停显示。 */
function RailButton({ icon: Icon, label, description, keys, active, onClick, children }: {
  icon: IconType | PluginIcon; label: string; description?: string; keys?: string; active?: boolean; onClick(): void; children?: ReactNode;
}) {
  return (
    <Tooltip content={label} shortcut={keys} side="right">
      <button type="button" aria-label={label} aria-description={description} aria-current={active || undefined} onClick={onClick} className={railButton}>
        {typeof Icon === "string" ? <PanelIcon name={Icon} weight={active ? "fill" : "regular"} /> : <Icon weight={active ? "fill" : "regular"} />}
        {children}
      </button>
    </Tooltip>
  );
}

function NewButton() {
  const t = useT();
  const active = useApp(({ page, selectedId, draft }) => !page && !selectedId && !draft.topic);
  return (
    <Tooltip content={t("app.newSession")} shortcut={shortcut("N")} side="right">
      <button
        type="button" aria-label={t("app.newSession")} aria-current={active || undefined} onClick={() => newDraft()}
        className="no-drag flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-sunken"
      >
        <NotePencilIcon className="size-icon-nav" />
      </button>
    </Tooltip>
  );
}

/** 在整页上再点一次它的图标，回到刚才的任务或草稿。 */
const togglePage = (page: NonNullable<AppState["page"]>, active: boolean) => setPage(active ? undefined : page);

/** “新建”下方的小箭头：新任务以外还能新建什么。不能新建总管时不显示。 */
function NewMenu() {
  const t = useT();
  const agent = useSuperAgent();
  if (!agent) return null;
  return (
    <Menu>
      <Tooltip content={t("app.newMoreHint")} side="right">
        <MenuTrigger aria-label={t("app.newMore")} className="no-drag flex h-4 w-9 shrink-0 items-center justify-center rounded-md text-fg-subtle outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus data-popup-open:bg-hover data-popup-open:text-fg">
          <CaretDownIcon className="size-icon" />
        </MenuTrigger>
      </Tooltip>
      <MenuPopup side="right">
        <MenuItem onClick={() => newDraft()}>
          <NotePencilIcon className="size-icon-toolbar text-fg-muted" /><span className="flex-1 pr-4">{t("app.newSession")}</span><Kbd>{shortcut("N")}</Kbd>
        </MenuItem>
        <MenuItem
          disabled={agent.status === "starting"} aria-label={superAgentLabel(agent)} aria-description={t("app.agentHint")} onClick={() => void openSuperAgent(agent)}
          className="h-auto items-start py-1.5"
        >
          <TreeStructureIcon className="mt-0.5 size-icon-toolbar shrink-0 text-fg-muted" />
          <span>{superAgentLabel(agent)}<span className="block max-w-56 text-meta text-fg-muted">{t("app.agentHint")}</span></span>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function TasksButton() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const page = useApp((state) => state.page);
  // 新话题页属于它的总管，不算新任务。
  const topic = useApp((state) => !!state.draft.topic);
  const full = useApp(isFullPage);
  const open = useSidebarOpen();
  const { count } = useNeeds();
  // 侧栏在时它自己会列出。这里连 Domo 自己的一起数。
  const badge = open ? 0 : count;
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (selectedId) last.current = selectedId;
  }, [selectedId]);
  function openTasks() {
    if (page) return setPage(undefined);
    if (selectedId) return toggleSidebar();
    // 在新建页：回到刚才看的任务，还没看过时打开第一个。上次的可能已经归档。
    const { sessionOrder, sessions, hosts } = useApp.getState();
    const shown = shownHostIds(hosts);
    const id = sessionOrder.find((item) => item === last.current) ?? sessionOrder.find((item) => shown.includes(sessions[item]?.hostId ?? ""));
    if (id) selectSession(id);
    else toggleSidebar();
  }
  return (
    <RailButton
      icon={ListChecksIcon} label={t("sidebar.tasks")} description={badge ? t("needs.count", { count: badge }) : undefined}
      active={!full && (!!selectedId || topic)} onClick={openTasks}
    >
      {badge > 0 && (
        <span aria-hidden data-badge className="absolute -top-0.5 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-status-waiting px-1 text-micro leading-none font-semibold text-sidebar tabular-nums ring-2 ring-sunken">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </RailButton>
  );
}

/** 插件提供的整页。几台电脑都有的只有一个图标。 */
function PageButton({ id }: { id: NonNullable<AppState["page"]> }) {
  const title = useApp((state) => pageTitle(state, id));
  const icon = useApp((state) => pageView(state, id)?.icon);
  const active = useApp((state) => {
    const [now, own] = [parsePage(state.page), parsePage(id)];
    return !!now && now.pluginId === own?.pluginId && now.viewId === own.viewId;
  });
  return icon && title ? <RailButton icon={icon} label={title} active={active} onClick={() => togglePage(id, active)} /> : null;
}

/** 左侧面板里最左一条图标栏，收起侧栏后仍保留。它比 macOS 的窗口按钮窄，所以从窗口按钮下面开始，上面那条归侧栏。 */
export function Rail() {
  const t = useT();
  const open = useLeftOpen();
  const sliding = useShell((state) => state.sliding && !state.dragging);
  const page = useApp((state) => state.page);
  const shown = useShownHosts();
  const picked = useShell((state) => state.pageHosts);
  const pages = useApp(useShallow((state) => pluginPages(state, shown, picked)));
  const plugins = useApp((state) => shown.some((id) => state.hosts[id]?.features.plugins));
  return (
    <div
      role="group" aria-label={t("sidebar.entries")}
      className={cn(
        "drag quiet-scroll flex w-13 shrink-0 flex-col items-center gap-1 bg-sunken pt-2 pb-2",
        isMac && open && "mt-11.5 rounded-tr-lg", sliding && "transition-[margin,border-radius] duration-slow",
      )}
    >
      <NewButton />
      <NewMenu />
      <span className="h-1.5 shrink-0" />
      <TasksButton />
      {pages.map((id) => <PageButton key={id.slice(id.indexOf("/"))} id={id} />)}
      {plugins && <RailButton icon={PuzzlePieceIcon} label={t("pages.plugins")} active={page === "plugins"} onClick={() => togglePage("plugins", page === "plugins")} />}
      <span className="flex-1" />
      <HostsMenu />
      {import.meta.env.VITE_DESIGN && <FeedbackButton />}
      <RailButton icon={GearSixIcon} label={t("app.settings")} keys={shortcut(",")} active={page === "settings"} onClick={() => togglePage("settings", page === "settings")} />
    </div>
  );
}
