// 右侧边栏：标签、开合、宽度和最大化。内容全部来自插件。
import { ArrowsInSimpleIcon, ArrowsOutSimpleIcon, CaretDownIcon, FolderIcon, PlusIcon, SidebarSimpleIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isMac, shortcut } from "@/lib/shortcuts";
import { openPlugins } from "@/state/actions";
import {
  closeTab, openPanel, PANEL_WIDTH, panelContext, panelOf, placeSession, switchProject, togglePanels, updatePlace, updateTab, usePanelOptions, usePanels, usePlace, usePlaceState, useViewBadge,
  type PanelOption, type PanelTab, type Place,
} from "@/state/panels";
import { SIDEBAR, useShell } from "@/state/shell";
import { managedProjects, useApp } from "@/state/store";
import { MAIN_SPACE } from "../sidebar/resize-handle";
import { PanelBody } from "./panel-body";
import { PanelIcon } from "./panel-icon";
import { PanelNote } from "./panel-note";

/** 图标栏 52，加左边距 8。 */
const RAIL = 60;
const MARGIN = 8;

const optionKey = ({ plugin, panel }: PanelOption) => `${plugin.manifest.id}/${panel.id}`;

/** 主区让出 420 后还放得下最小宽度就并排，否则盖在主区上面。 */
function useLayout(wanted: number): { docked: boolean; width: number; max: number } {
  const [window_, setWindow] = useState(window.innerWidth);
  useEffect(() => {
    const measure = () => setWindow(window.innerWidth);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const open = useShell((state) => state.open);
  const side = useShell((state) => state.width);
  const left = open ? Math.max(SIDEBAR.min, Math.min(side, window_ - MAIN_SPACE)) : RAIL;
  const beside = window_ - left - MAIN_SPACE - MARGIN;
  const docked = beside >= PANEL_WIDTH.min;
  const max = docked ? beside : window_ - RAIL - MARGIN;
  return { docked, max, width: Math.max(PANEL_WIDTH.min, Math.min(wanted, max)) };
}

function Handle({ place, width, max }: { place: Place; width: number; max: number }) {
  const t = useT();
  const resize = (next: number) => updatePlace(place.key, () => ({ width: Math.round(Math.max(PANEL_WIDTH.min, Math.min(max, next))) }));
  const nudge = (event: KeyboardEvent) => {
    const step = { ArrowLeft: 10, ArrowRight: -10 }[event.key];
    if (!step) return;
    event.preventDefault();
    resize(width + step);
  };
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label={t("panels.resize")} aria-valuemin={PANEL_WIDTH.min} aria-valuemax={max} aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        // 拖动时网页不能接走指针。
        usePanels.setState({ dragging: true });
      }}
      onPointerMove={(event: PointerEvent<HTMLElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(window.innerWidth - MARGIN - event.clientX);
      }}
      onLostPointerCapture={() => usePanels.setState({ dragging: false })}
      onDoubleClick={() => resize(PANEL_WIDTH.initial)}
      onKeyDown={nudge}
      className="no-drag group absolute inset-y-0 left-0 z-10 w-2 cursor-col-resize touch-none outline-none"
    >
      <span className="absolute inset-y-0 left-0 w-px bg-linear-to-b from-transparent via-link via-50% to-transparent opacity-0 transition-opacity group-hover:opacity-80 group-focus-visible:opacity-100 group-active:opacity-100" />
    </div>
  );
}

function Tab({ place, tab, active, onClose }: { place: Place; tab: PanelTab; active: boolean; onClose(title: string): void }) {
  const t = useT();
  const plugin = useApp((state) => state.hosts[place.hostId]?.plugins.find((item) => item.manifest.id === tab.pluginId));
  const own = usePanels((state) => state.badges[tab.id]);
  const badge = useViewBadge(place.hostId, { pluginId: tab.pluginId, viewId: tab.viewId, ...panelContext(place, tab) }) ?? own;
  const panel = panelOf(plugin, tab.viewId);
  const title = tab.title || (panel ? localized(panel.title) : tab.viewId);
  const element = useRef<HTMLDivElement>(null);
  // 标题和角标会让标签变宽，变化后也要保证当前标签完整可见。
  useEffect(() => {
    if (!active) return;
    const observer = new ResizeObserver(([entry]) => entry!.target.scrollIntoView({ block: "nearest", inline: "nearest" }));
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [active]);
  return (
    <div ref={element} className={cn("no-drag group flex h-row max-w-44 min-w-0 shrink-0 items-center rounded-md text-meta", active ? "bg-selected text-fg" : "text-fg-muted hover:bg-hover hover:text-fg")}>
      <button
        type="button" role="tab" id={`tab-${tab.id}`} aria-selected={active} aria-controls={`panel-${tab.id}`} tabIndex={active ? 0 : -1} title={title}
        onClick={() => updatePlace(place.key, () => ({ active: tab.id }))}
        onAuxClick={(event) => { if (event.button === 1) onClose(title); }}
        className="flex h-full min-w-0 items-center gap-1.5 rounded-md pl-2 outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {panel && <PanelIcon name={panel.icon} className="size-icon shrink-0" />}
        <span className="truncate">{title}</span>
        {badge && <span className="shrink-0 rounded-full bg-hover px-1.5 text-meta text-fg-muted tabular-nums">{badge}</span>}
      </button>
      <button
        type="button" aria-label={t("panels.close", { title })} onClick={() => onClose(title)}
        className={cn("mx-1 grid size-icon-toolbar shrink-0 place-items-center rounded-sm outline-none hover:bg-hover focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus", !active && "opacity-0 group-hover:opacity-100")}
      >
        <XIcon className="size-icon-sm" />
      </button>
    </div>
  );
}

function Empty({ hostId, options, hidden }: { hostId: string; options: PanelOption[]; hidden: boolean }) {
  const t = useT();
  if (!options.length) {
    return (
      <PanelNote title={t("panels.none")} detail={t(hidden ? "panels.noneHere" : "panels.noneDesc")}>
        {!hidden && <Button onClick={() => openPlugins(hostId)}>{t("panels.goPlugins")}</Button>}
      </PanelNote>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6">
      <p className="text-meta text-fg-subtle">{t("panels.choose")}</p>
      <ul className="flex w-full max-w-72 flex-col gap-1.5">
        {options.map((option) => (
          <li key={optionKey(option)}>
            <button
              type="button" onClick={() => openPanel(option.plugin.manifest.id, option.panel.id)}
              className="flex h-9 w-full items-center gap-2.5 rounded-lg border border-line px-3 text-left text-ui text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
            >
              <PanelIcon name={option.panel.icon} className="size-icon-toolbar shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">{localized(option.panel.title)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 总管可以负责多个项目，在这里选面板打开哪一个。 */
function ProjectBar({ place, tab, onSwitch }: { place: Place; tab: PanelTab; onSwitch(projectId: string | undefined): void }) {
  const t = useT();
  const host = useApp((state) => state.hosts[place.hostId]);
  const plugin = host?.plugins.find((item) => item.manifest.id === tab.pluginId);
  const managed = useApp(useShallow((state) => managedProjects(state) ?? []));
  // 在另一台电脑上运行的总管，自己的文件夹不在这台电脑上。
  const own = useApp((state) => place.sessionId !== undefined && !placeSession(state, place)?.remote);
  if (!place.agent || panelOf(plugin, tab.viewId)?.requires !== "project" || managed.length + Number(own) < 2) return null;
  const name = tab.projectId ? host?.projects.find(({ id }) => id === tab.projectId)?.name ?? tab.projectId : t("panels.ownFolder");
  return (
    <div className="flex h-9 shrink-0 items-center border-b border-line-subtle px-2">
      <Menu>
        <MenuTrigger render={<Button size="sm" variant="ghost" className="min-w-0 shrink" title={name} aria-label={t("panels.project", { name })} />}>
          <FolderIcon /><span className="truncate">{name}</span><CaretDownIcon className="size-icon-sm!" />
        </MenuTrigger>
        <MenuPopup>
          <MenuRadioGroup value={tab.projectId ?? ""} onValueChange={(id: string) => onSwitch(id || undefined)}>
            {managed.map((project) => <MenuRadioItem key={project.id} value={project.id} closeOnClick>{project.name}</MenuRadioItem>)}
            {own && <MenuRadioItem value="" closeOnClick>{t("panels.ownFolder")}</MenuRadioItem>}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function Panels({ place, hidden }: { place: Place; hidden: boolean }) {
  const t = useT();
  const { tabs, active, width: wanted } = usePlaceState(place.key);
  const { options, hidden: more } = usePanelOptions(place);
  const maximized = usePanels((state) => state.maximized);
  const sidebar = useShell((state) => state.open);
  const { docked, width, max } = useLayout(wanted);
  const [closing, setClosing] = useState<{ tab: PanelTab; title: string; then(): void }>();
  // 点开过的才加载，之后切走也留着。
  const [seen, setSeen] = useState<string[]>([]);
  if (active && !hidden && !seen.includes(active)) setSeen([...seen, active]);

  const close = (tab: PanelTab, title: string, then = () => closeTab(place, tab)) => {
    if (tab.confirmClose) setClosing({ tab, title, then });
    else then();
  };
  const move = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || (event.target as HTMLElement).role !== "tab") return;
    const next = tabs[(tabs.findIndex((tab) => tab.id === active) + step + tabs.length) % tabs.length]!;
    updatePlace(place.key, () => ({ active: next.id }));
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  const style: CSSProperties = maximized ? { left: sidebar ? "var(--side)" : RAIL } : { width };
  return (
    <aside
      aria-label={t("panels.title")} hidden={hidden} style={style}
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-line bg-app",
        maximized ? "absolute inset-y-2 right-2 z-30" : docked ? "relative my-2 mr-2 shrink-0" : "absolute inset-y-2 right-2 z-30 shadow-popover",
        hidden && "hidden",
      )}
    >
      {!maximized && <Handle place={place} width={width} max={max} />}
      {/* 最大化且侧栏收起时，给左上角的窗口按钮让位。 */}
      <div className={cn("drag flex h-13 shrink-0 items-center gap-1 pr-3 pl-3", maximized && !sidebar && (isMac ? "pl-41" : "pl-23"))}>
        <div role="tablist" aria-label={t("panels.tabs")} onKeyDown={move} className="quiet-scroll flex min-w-0 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => <Tab key={tab.id} place={place} tab={tab} active={tab.id === active} onClose={(title) => close(tab, title)} />)}
        </div>
        {tabs.length > 0 && options.length > 0 && (
          <Menu>
            <MenuTrigger render={<Button variant="ghost" size="icon-sm" className="no-drag" aria-label={t("panels.add")} />}><PlusIcon /></MenuTrigger>
            <MenuPopup>
              {options.map((option) => (
                <MenuItem key={optionKey(option)} onClick={() => openPanel(option.plugin.manifest.id, option.panel.id)}>
                  <PanelIcon name={option.panel.icon} className="size-icon text-fg-muted" />{localized(option.panel.title)}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        )}
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1">
          <Tooltip content={t(maximized ? "panels.restore" : "panels.maximize")} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={t(maximized ? "panels.restore" : "panels.maximize")} aria-pressed={maximized}
              onClick={() => usePanels.setState({ maximized: !maximized })}>
              {maximized ? <ArrowsInSimpleIcon /> : <ArrowsOutSimpleIcon />}
            </Button>
          </Tooltip>
          <Tooltip content={t("panels.collapse")} shortcut={shortcut("\\")} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={t("panels.collapse")} onClick={togglePanels}><SidebarSimpleIcon /></Button>
          </Tooltip>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 border-t border-line">
        {tabs.length === 0 && <Empty hostId={place.hostId} options={options} hidden={more} />}
        {tabs.filter((tab) => seen.includes(tab.id)).map((tab) => (
          <div
            key={tab.id} role="tabpanel" id={`panel-${tab.id}`} aria-labelledby={`tab-${tab.id}`}
            className={cn("absolute inset-0 flex flex-col", tab.id !== active && "hidden")}
          >
            <ProjectBar place={place} tab={tab} onSwitch={(projectId) => close(tab, tab.title ?? tab.viewId, () => switchProject(place, tab, projectId))} />
            <div className="relative min-h-0 flex-1"><PanelBody
              tab={tab} place={place} find="panels" hidden={hidden || tab.id !== active}
              onUpdate={({ badge, ...change }) => {
                if (Object.keys(change).length) updateTab(place.key, tab.id, change);
                if (badge !== undefined) usePanels.setState(({ badges }) => ({ badges: { ...badges, [tab.id]: badge } }));
              }}
            /></div>
          </div>
        ))}
      </div>
      <Dialog open={!!closing} onOpenChange={(open) => { if (!open) setClosing(undefined); }}>
        <DialogPopup title={t("panels.confirmTitle", { title: closing?.title ?? "" })} description={t("panels.confirmDesc")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
            <Button variant="primary" onClick={() => { closing!.then(); setClosing(undefined); }}>{t("common.close")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </aside>
  );
}

/** 切换任务时换一组标签，收起时只是隐藏。插件页和设置页不显示。 */
export function SidePanel() {
  const place = usePlace();
  const { open } = usePlaceState(place.key);
  const page = useApp((state) => state.page);
  return <Panels key={place.key} place={place} hidden={!open || !!page} />;
}
