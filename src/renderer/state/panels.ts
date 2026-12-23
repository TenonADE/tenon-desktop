// 右侧边栏的状态：每个任务各记住打开的标签和宽度，没有任务时按项目记。存在本机，重启后保留。
import type { JsonValue, OpenPluginPanel, PluginInfo, PluginLink, PluginPanel, Session } from "@tenonade/protocol";
import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { RequestError, type PanelStream } from "../lib/client";
import { isCoordinator, superAgent } from "../lib/plugins";
import { openPeerSession, selectSession } from "./actions";
import { clientFor, viewKey, type ViewRef } from "./connections";
import { composerHost, sessionHost, useApp, type AppState, type HostState } from "./store";

export const PANEL_WIDTH = { min: 320, initial: 460 };
/** 保留最近用过的这么多个任务或项目。 */
const LIMIT = 50;

/** 面板打开在哪个任务或项目里。 */
export interface Place {
  key: string;
  hostId: string;
  sessionId?: string;
  projectId?: string;
}

export interface PanelTab {
  id: string;
  pluginId: string;
  viewId: string;
  /** 面板自己改过的标题。 */
  title?: string;
  /** 面板存下的内容，重新打开时交还给它。 */
  state?: JsonValue;
  /** 有没完成的工作，关闭前先确认。 */
  confirmClose?: boolean;
}

interface PlaceState {
  open: boolean;
  width: number;
  tabs: PanelTab[];
  active?: string;
}

interface PanelsState {
  places: Record<string, PlaceState>;
  /** 以下只在本次运行有效，键为标签 ID。 */
  badges: Record<string, string>;
  /** 等着交给面板打开的文件、改动或网址。 */
  targets: Record<string, PluginLink[]>;
  /** 整页存下的内容，键为页面 ID。离开再回来时交还给它。 */
  pages: Record<string, JsonValue>;
  maximized: boolean;
  dragging: boolean;
}

const EMPTY: PlaceState = { open: false, width: PANEL_WIDTH.initial, tabs: [] };

export const usePanels = create<PanelsState>()(persist((): PanelsState => ({
  places: {}, badges: {}, targets: {}, pages: {}, maximized: false, dragging: false,
}), {
  name: "tenon:panels",
  partialize: ({ places }) => ({ places }),
}));

/** 正在显示的 web 面板。closing 之后由 closeTab 负责关闭，面板卸载时不再当作暂时断开。 */
export interface LivePanel {
  opened?: Promise<PanelStream>;
  closing?: boolean;
}
export const livePanels = new Map<string, LivePanel>();

function placeOf(state: AppState): Place {
  const hostId = composerHost(state).id;
  if (state.selectedId) return { key: state.selectedId, hostId, sessionId: state.selectedId };
  const { projectId } = state.draft;
  return { key: `${hostId}/${projectId ?? ""}`, hostId, projectId };
}

export const usePlace = () => useApp(useShallow(placeOf));
export const usePlaceState = (key: string) => usePanels((state) => state.places[key] ?? EMPTY);
const currentPlace = () => placeOf(useApp.getState());

export function updatePlace(key: string, change: (place: PlaceState) => Partial<PlaceState>): void {
  usePanels.setState(({ places }) => {
    const { [key]: place = EMPTY, ...others } = places;
    // 最近改过的排在最后，超出时去掉最早的。
    return { places: Object.fromEntries([...Object.entries(others), [key, { ...place, ...change(place) }] as const].slice(-LIMIT)) };
  });
}

export function updateTab(key: string, id: string, change: Partial<PanelTab>): void {
  updatePlace(key, ({ tabs }) => ({ tabs: tabs.map((tab) => tab.id === id ? { ...tab, ...change } : tab) }));
}

export const panelOf = (plugin: PluginInfo | undefined, viewId: string) =>
  plugin?.manifest.contributes.panels?.find((panel) => panel.id === viewId);

/** 缺少的条件。协调插件的面板只属于它的总管。在另一台电脑上执行的任务，文件不在这台电脑上。 */
export function missing({ plugin, panel: { requires } }: PanelOption, { sessionId, projectId }: Place, session: Session | undefined): "agent" | "session" | "project" | undefined {
  if (isCoordinator(plugin) && !session?.plugins?.some((binding) => binding.pluginId === plugin.manifest.id)) return "agent";
  if (requires === "session" && !sessionId) return "session";
  if (requires === "project" && (sessionId ? session?.remote : !projectId)) return "project";
}

export const placeSession = (state: AppState, { sessionId }: Place) => sessionId === undefined ? undefined : state.sessions[sessionId]?.session;

export interface PanelOption {
  plugin: PluginInfo;
  panel: PluginPanel;
}

export const enabledPanels = (host: HostState): PanelOption[] => host.plugins.filter((plugin) => plugin.enabled)
  .flatMap((plugin) => (plugin.manifest.contributes.panels ?? []).map((panel) => ({ plugin, panel })));

/** 这里能打开的面板。hidden 为真表示还有面板因为没选项目或任务而没列出。 */
export function usePanelOptions(place: Place): { options: PanelOption[]; hidden: boolean } {
  const host = useApp((state) => state.hosts[place.hostId]);
  const session = useApp((state) => placeSession(state, place));
  return useMemo(() => {
    const all = host ? enabledPanels(host) : [];
    const options = all.filter((option) => !missing(option, place, session));
    return { options, hidden: options.length < all.length };
  }, [host, place, session]);
}

export const togglePanels = (): void => {
  if (useApp.getState().page) return;
  updatePlace(currentPlace().key, ({ open }) => ({ open: !open }));
};

/** 在右侧边栏打开一个面板。已经打开的切过去，允许多个的面板另开一个。target 交给已打开的面板。 */
export function openPanel(pluginId: string, viewId: string, { target }: { target?: PluginLink } = {}): void {
  const { key, hostId } = currentPlace();
  const panel = panelOf(useApp.getState().hosts[hostId]?.plugins.find((plugin) => plugin.manifest.id === pluginId), viewId);
  if (!panel) return;
  const { tabs, active } = usePanels.getState().places[key] ?? EMPTY;
  const same = tabs.filter((tab) => tab.pluginId === pluginId && tab.viewId === viewId);
  const existing = panel.multiple && !target ? undefined : same.find((tab) => tab.id === active) ?? same.at(-1);
  const tab = existing ?? { id: crypto.randomUUID(), pluginId, viewId };
  if (target) usePanels.setState(({ targets }) => ({ targets: { ...targets, [tab.id]: [...targets[tab.id] ?? [], target] } }));
  updatePlace(key, () => ({ open: true, active: tab.id, tabs: existing ? tabs : [...tabs, tab] }));
}

/** 这个任务是总管时，它的任务面板。插件停用或没有面板时返回 undefined。 */
export function boardOf(state: AppState, sessionId: string): PanelOption | undefined {
  const host = sessionHost(state, sessionId);
  const binding = superAgent(state.sessions[sessionId]?.session?.plugins, host?.plugins ?? []);
  return binding && host?.features.pluginPanels ? enabledPanels(host).find(({ plugin }) => plugin.manifest.id === binding.pluginId) : undefined;
}

/** 原生列表视图当前的内容。电脑断线、插件停用或读取失败时没有，不用留下的旧内容。 */
export function listContent(state: AppState, hostId: string, view: ViewRef) {
  const host = state.hosts[hostId];
  if (host?.connection.status !== "open" || !host.plugins.some(({ manifest, enabled }) => enabled && manifest.id === view.pluginId)) return;
  const { content, error } = host.pluginViews[viewKey(view)] ?? {};
  return !error && content?.type === "list" ? content : undefined;
}

/** 原生视图给自己标的角标。 */
export const useViewBadge = (hostId: string, view: ViewRef) => useApp((state) => listContent(state, hostId, view)?.badge);

/** 打开一个总管，并展开它的任务面板。 */
export function openAgent(sessionId: string): void {
  selectSession(sessionId);
  const board = boardOf(useApp.getState(), sessionId);
  if (board) openPanel(board.plugin.manifest.id, board.panel.id);
}

/** 能打开这类内容的面板，没有时返回 undefined。 */
export function openerFor(state: AppState, type: PluginLink["type"]): PanelOption | undefined {
  const place = placeOf(state);
  const session = placeSession(state, place);
  return enabledPanels(composerHost(state)).find(({ plugin, panel }) => !missing({ plugin, panel }, place, session) &&
    plugin.manifest.contributes.openers?.some((opener) => opener.panel === panel.id && opener.accepts.some((kind) => kind === type)));
}

/** 打开任务、文件、改动或网址，任务按 hostId 所在的电脑找。没有面板能打开文件或改动时返回 false。 */
export function openTarget(target: PluginLink, hostId = currentPlace().hostId): boolean {
  if (target.type === "session") {
    // 已经在这个任务里，要做的就是在输入框答复。
    if (!target.itemId && target.sessionId === currentPlace().sessionId && !useApp.getState().page) {
      useApp.setState(({ focusInput, sessions }) => ({
        focusInput: focusInput + 1, requestId: sessions[target.sessionId]?.pendingRequests.length ? null : undefined,
      }));
    } else openPeerSession(target.sessionId, hostId, target.peerId, undefined, target.itemId);
    return true;
  }
  const opener = openerFor(useApp.getState(), target.type);
  if (opener) openPanel(opener.plugin.manifest.id, opener.panel.id, { target });
  else if (target.type === "url") window.open(target.url);
  else return false;
  return true;
}

const without = <T,>(record: Record<string, T>, id: string) => {
  const { [id]: _, ...others } = record;
  return others;
};

interface Closing {
  hostId: string;
  command: OpenPluginPanel;
}

/** 因为断线没能告诉插件的关闭，重新连上后补发。 */
const unsent: Closing[] = [];

useApp.subscribe(({ hosts }) => {
  for (const closing of unsent.splice(0)) {
    const host = hosts[closing.hostId];
    if (host?.connection.status === "open") void sendClosed(closing);
    else if (host) unsent.push(closing);
  }
});

/** 没有打开着的面板时，带着它存下的内容接上再关，插件才知道是哪份工作不再需要。 */
async function sendClosed(closing: Closing, opened?: Promise<PanelStream>): Promise<void> {
  const { hostId, command } = closing;
  if (!opened && command.state === undefined) return;
  try {
    const panel = await (opened ?? clientFor(hostId).openPanel(command, { onMessage() {}, onEnd() {} }));
    await panel.close("closed");
  } catch (error) {
    // daemon 明确拒绝时插件已经不在运行，其余是断线。
    if (!(error instanceof RequestError)) unsent.push(closing);
  }
}

export function closeTab(place: Place, tab: PanelTab): void {
  const live = livePanels.get(tab.id);
  const { pluginId, viewId, state } = tab;
  const { hostId, sessionId, projectId } = place;
  if (live) live.closing = true;
  void sendClosed({ hostId, command: { type: "OpenPluginPanel", pluginId, viewId, sessionId, projectId, state } }, live?.opened);
  updatePlace(place.key, ({ tabs, active }) => {
    const at = tabs.findIndex((item) => item.id === tab.id);
    const rest = tabs.filter((item) => item.id !== tab.id);
    return { tabs: rest, active: active === tab.id ? (rest[at] ?? rest.at(-1))?.id : active };
  });
  usePanels.setState(({ badges, targets }) => ({ badges: without(badges, tab.id), targets: without(targets, tab.id) }));
}
