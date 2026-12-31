// 右侧边栏：插件和 HTML 运行标签共用开合、宽度和最大化。
import { artifactIcons } from "../workbench-link";
import { ArrowLeftIcon, ArrowsInSimpleIcon, ArrowsOutSimpleIcon, CaretDownIcon, PlusIcon, SidebarSimpleIcon, XIcon } from "@/components/ui/icons.gen";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { openPlugins } from "@/state/actions";
import { backToChat, togglePanels, useLayout } from "@/state/layout";
import {
  closeTab, openPanel, PANEL_WIDTH, panelContext, panelOf, switchProject, updatePlace, updateTab, usePanelOptions, usePanels, usePlace, usePlaceState, useViewBadge,
  type PanelOption, type PanelTab, type Place, type PluginTab,
} from "@/state/panels";
import { RAIL } from "@/state/shell";
import { managedProjects, useApp } from "@/state/store";
import { PanelBody } from "./panel-body";
import { PanelIcon } from "./panel-icon";
import { PanelNote } from "./panel-note";

const optionKey = ({ plugin, panel }: PanelOption) => `${plugin.manifest.id}/${panel.id}`;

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
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(window.innerWidth - event.clientX);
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
  const artifact = tab.pluginId === undefined;
  const badge = useViewBadge(place.hostId, artifact ? undefined : { pluginId: tab.pluginId, viewId: tab.viewId, ...panelContext(place, tab) }) ?? own;
  const panel = artifact ? undefined : panelOf(plugin, tab.viewId);
  const summary = useApp(s => "artifactId" in tab ? s.hosts[tab.hostId]?.artifacts?.find(a => a.id === tab.artifactId) : undefined);
  const Icon = artifactIcons["artifactId" in tab ? tab.kind ?? summary?.kind ?? "html" : "html"];
  const title = artifact ? summary?.title ?? tab.title : tab.title || (panel ? localized(panel.title) : tab.viewId);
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
        {"artifactId" in tab ? <Icon className="size-icon shrink-0" /> : artifact && <PanelIcon name="play" className="size-icon shrink-0" />}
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
              className="flex h-9 w-full items-center gap-2.5 rounded-md bg-field px-3 text-left text-ui text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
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
function ProjectBar({ place, tab, onSwitch }: { place: Place; tab: PluginTab; onSwitch(projectId: string | undefined): void }) {
  const t = useT();
  const host = useApp((state) => state.hosts[place.hostId]);
  const plugin = host?.plugins.find((item) => item.manifest.id === tab.pluginId);
  const managed = useApp(useShallow((state) => managedProjects(state) ?? []));
  const own = place.sessionId !== undefined;
  if (!place.agent || panelOf(plugin, tab.viewId)?.requires !== "project" || managed.length + Number(own) < 2) return null;
  const project = host?.projects.find(({ id }) => id === tab.projectId);
  const name = tab.projectId ? project?.name ?? tab.projectId : t("panels.ownFolder");
  return (
    <div className="flex h-9 shrink-0 items-center border-b border-line-subtle px-2">
      <Menu>
        <MenuTrigger render={<Button size="sm" variant="ghost" className="min-w-0 shrink" title={name} aria-label={t("panels.project", { name })} />}>
          <ProjectIcon project={project} className="size-icon" /><span className="truncate">{name}</span><CaretDownIcon className="size-icon-sm!" />
        </MenuTrigger>
        <MenuPopup>
          <MenuRadioGroup value={tab.projectId ?? ""} onValueChange={(id: string) => onSwitch(id || undefined)}>
            {managed.map((item) => <MenuRadioItem key={item.id} value={item.id} closeOnClick>
              <ProjectIcon project={item} className="size-icon" /><span className="truncate">{item.name}</span>
            </MenuRadioItem>)}
            {own && <MenuRadioItem value="" closeOnClick><ProjectIcon className="size-icon" />{t("panels.ownFolder")}</MenuRadioItem>}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function Panels({ place, hidden }: { place: Place; hidden: boolean }) {
  const t = useT();
  const { tabs, active } = usePlaceState(place.key);
  const { options, hidden: more } = usePanelOptions(place);
  const full = useLayout(({ panel }) => panel === "full");
  const narrow = useLayout((layout) => layout.narrow);
  const sidebar = useLayout((layout) => layout.sidebar);
  const width = useLayout((layout) => layout.width);
  const max = useLayout((layout) => layout.max);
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

  return (
    <aside
      aria-label={t("panels.title")} hidden={hidden} style={full ? { left: sidebar ? "var(--side)" : RAIL } : { width }}
      className={cn(
        "wall-column flex flex-col overflow-hidden bg-wall-panel",
        // 占满时沿用左侧栏的分割线，标题栏还在上面。
        full ? "absolute top-16 right-0 bottom-0 z-10" : "relative shrink-0 border-l border-line-subtle",
        hidden && "hidden",
      )}
    >
      {!full && <Handle place={place} width={width} max={max} />}
      <div className="drag flex h-12 shrink-0 items-center gap-1 px-3">
        {full && (
          <Button variant="ghost" size="sm" className="no-drag mr-1 shrink-0 bg-selected font-semibold text-fg hover:bg-selected" onClick={backToChat}>
            <ArrowLeftIcon />{t("panels.back")}
          </Button>
        )}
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
          {!narrow && (
            <Tooltip content={t(full ? "panels.restore" : "panels.maximize")} side="bottom">
              <Button variant="ghost" size="icon-sm" aria-label={t(full ? "panels.restore" : "panels.maximize")} aria-pressed={full}
                onClick={() => usePanels.setState({ maximized: !full })}>
                {full ? <ArrowsInSimpleIcon /> : <ArrowsOutSimpleIcon />}
              </Button>
            </Tooltip>
          )}
          <Tooltip content={t("panels.collapse")} shortcut={shortcut("\\")} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={t("panels.collapse")} onClick={togglePanels}><SidebarSimpleIcon /></Button>
          </Tooltip>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 border-t border-line-subtle">
        {tabs.length === 0 && <Empty hostId={place.hostId} options={options} hidden={more} />}
        {tabs.filter((tab) => seen.includes(tab.id)).map((tab) => (
          <div
            key={tab.id} role="tabpanel" id={`panel-${tab.id}`} aria-labelledby={`tab-${tab.id}`}
            className={cn("absolute inset-0 flex flex-col", tab.id !== active && "hidden")}
          >
            {tab.pluginId !== undefined && <ProjectBar place={place} tab={tab} onSwitch={(projectId) => close(tab, tab.title ?? tab.viewId, () => switchProject(place, tab, projectId))} />}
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
  const hidden = useLayout(({ panel }) => panel === "hidden");
  return <Panels key={place.key} place={place} hidden={hidden} />;
}
