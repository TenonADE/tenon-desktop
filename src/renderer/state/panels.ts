// 右侧边栏的状态：每个任务各记住打开的标签和宽度，没有任务时按项目记。存在本机，重启后保留。
import type { JsonValue, OpenPluginPanel, PluginArtifactFileLink, PluginFileLink, PluginInfo, PluginLink, PluginPanel, Session, UsageRecord } from "@tenonade/protocol";
import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { validArtifactPath } from "../lib/artifact-host";
import { RequestError, type PanelStream } from "../lib/client";
import { isCoordinator, superAgent } from "../lib/plugins";
import { openPeerSession } from "./actions";
import { clientFor, viewKey, type ViewRef } from "./connections";
import { composerHost, managedProjects, sessionHost, useApp, type AppState, type HostState } from "./store";

/** board 是 Domo 默认打开时的宽度。 */
export const PANEL_WIDTH = { min: 320, initial: 460, board: 360 };
/** 保留最近用过的这么多个任务或项目。 */
const LIMIT = 50;

/** 面板打开在哪个任务或项目里。 */
export interface Place {
  key: string;
  hostId: string;
  sessionId?: string;
  /** 在总管和它的话题里是默认打开的项目。 */
  projectId?: string;
  /** 总管和它的话题。它们不属于项目，按项目工作的面板要选一个负责的项目。 */
  agent?: boolean;
}

interface TabState {
  id: string;
  /** 总管里打开的是哪个负责的项目，省略时是总管自己的文件夹。 */
  projectId?: string;
  /** 面板自己改过的标题。 */
  title?: string;
  /** 面板存下的内容，重新打开时交还给它。 */
  state?: JsonValue;
  /** 有没完成的工作，关闭前先确认。 */
  confirmClose?: boolean;
}

export type PluginTab = TabState & { pluginId: string; viewId: string; entryPath?: never };
type SnapshotTab = TabState & { hostId: string; artifactId: string; version?: number; title: string; entryPath?: never; pluginId?: never; viewId?: never };
export type ArtifactTab = TabState & { entryPath: string; title: string; pluginId?: never; viewId?: never };
type NoteTab = TabState & { hostId: string; noteId: string; title: string; entryPath?: never; pluginId?: never; viewId?: never };
export type PanelTab = PluginTab | ArtifactTab | SnapshotTab | NoteTab;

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
  /** 等着交给面板打开的目标。 */
  targets: Record<string, PluginLink[]>;
  /** 整页存下的内容，键为页面 ID。离开再回来时交还给它。 */
  pages: Record<string, JsonValue>;
  maximized: boolean;
  /** 刚打开过右侧边栏，窗口放不下时先收起左侧栏，见 layout.ts。 */
  panelFirst: boolean;
  dragging: boolean;
}

const EMPTY: PlaceState = { open: false, width: PANEL_WIDTH.initial, tabs: [] };

export const usePanels = create<PanelsState>()(persist((): PanelsState => ({
  places: {}, badges: {}, targets: {}, pages: {}, maximized: false, panelFirst: false, dragging: false,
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
  const managed = managedProjects(state);
  const agent = managed && { agent: true, projectId: managed[0]?.id };
  if (state.selectedId) return { key: state.selectedId, hostId, sessionId: state.selectedId, ...agent };
  const { projectId, topic } = state.draft;
  if (topic) return { key: `topic:${topic.mainId}`, hostId, ...agent };
  // 聊笔记时切换项目仍看同一篇，普通新对话的标签不受影响。
  return { key: `${hostId}/${state.draft.workbenchKey ?? projectId ?? ""}`, hostId, ...(projectId && { projectId }) };
}

export const usePlace = () => useApp(useShallow(placeOf));
export const currentPlace = () => placeOf(useApp.getState());

/** 没动过右侧边栏的 Domo 默认打开它的任务面板，key 就是会话 ID。 */
function initialState(board: { pluginId?: string; viewId?: string }): PlaceState {
  const { pluginId, viewId } = board;
  return pluginId && viewId ? { open: true, width: PANEL_WIDTH.board, tabs: [{ id: "board", pluginId, viewId }], active: "board" } : EMPTY;
}

function boardIds(state: AppState, key: string) {
  // 插件停用后页签还在，可以从里面重新启用。
  const host = sessionHost(state, key);
  const pluginId = host?.features.pluginPanels ? superAgent(state.sessions[key]?.session?.plugins, host.plugins)?.pluginId : undefined;
  return { pluginId, viewId: host?.plugins.find(({ manifest }) => manifest.id === pluginId)?.manifest.contributes.panels?.[0]?.id };
}

export const placeStateOf = (state: AppState, places: PanelsState["places"], key: string) => places[key] ?? initialState(boardIds(state, key));

export function usePlaceState(key: string): PlaceState {
  const saved = usePanels((state) => state.places[key]);
  const { pluginId, viewId } = useApp(useShallow((state) => boardIds(state, key)));
  return useMemo(() => saved ?? initialState({ pluginId, viewId }), [saved, pluginId, viewId]);
}

export function updatePlace(key: string, change: (place: PlaceState) => Partial<PlaceState>): void {
  usePanels.setState(({ places }) => {
    const { [key]: _, ...others } = places;
    const place = placeStateOf(useApp.getState(), places, key);
    // 最近改过的排在最后，超出时去掉最早的。
    return { places: Object.fromEntries([...Object.entries(others), [key, { ...place, ...change(place) }] as const].slice(-LIMIT)) };
  });
}

export function updateTab(key: string, id: string, change: Partial<TabState>): void {
  updatePlace(key, ({ tabs }) => ({ tabs: tabs.map((tab) => tab.id === id && tab.pluginId !== undefined ? { ...tab, ...change } : tab) }));
}

export const panelOf = (plugin: PluginInfo | undefined, viewId: string) =>
  plugin?.manifest.contributes.panels?.find((panel) => panel.id === viewId);

/** 缺少的条件。协调插件的面板只属于它的总管。 */
export function missing({ plugin, panel: { requires } }: PanelOption, { sessionId, projectId }: Place, session: Session | undefined): "agent" | "session" | "project" | undefined {
  if (isCoordinator(plugin) && !session?.plugins?.some((binding) => binding.pluginId === plugin.manifest.id)) return "agent";
  if (requires === "session" && !sessionId) return "session";
  if (requires === "project" && !sessionId && !projectId) return "project";
}

/** 打开面板时告诉插件的任务或项目。只带项目时，插件在那个项目的文件夹里工作。 */
export function panelContext({ sessionId, projectId, agent }: Place, tab: PanelTab): { sessionId?: string; projectId?: string } {
  if (agent && tab.projectId) return { projectId: tab.projectId };
  return sessionId ? { sessionId } : { projectId };
}

/** 在总管里打开面板时用哪个项目：文件在哪个项目里就用哪个，不在负责的项目里就用总管自己的文件夹。 */
function projectFor({ sessionId, projectId, agent }: Place, { requires }: PluginPanel, target?: PluginLink): string | undefined {
  if (!agent || requires !== "project") return;
  if (!sessionId || (target?.type !== "file" && target?.type !== "diff")) return projectId;
  return managedProjects(useApp.getState())!.filter(({ path }) => target.path.startsWith(path + "/"))
    .toSorted((a, b) => b.path.length - a.path.length)[0]?.id;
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

/** 在右侧边栏打开一个面板。已经打开的切过去，允许多个的面板另开一个。target 交给已打开的面板。 */
export function openPanel(pluginId: string, viewId: string, { target, projectId: sourceProject }: { target?: PluginLink; projectId?: string } = {}): void {
  const place = currentPlace();
  const { key, hostId } = place;
  const panel = panelOf(useApp.getState().hosts[hostId]?.plugins.find((plugin) => plugin.manifest.id === pluginId), viewId);
  if (!panel) return;
  const { tabs, active } = placeStateOf(useApp.getState(), usePanels.getState().places, key);
  const projectId = place.agent && sourceProject ? sourceProject : projectFor(place, panel, target);
  const same = tabs.filter((tab) => tab.pluginId === pluginId && tab.viewId === viewId && (!target || tab.projectId === projectId));
  const existing = panel.multiple && !target ? undefined : same.find((tab) => tab.id === active) ?? same.at(-1);
  const tab = existing ?? { id: crypto.randomUUID(), pluginId, viewId, projectId };
  if (target) usePanels.setState(({ targets }) => ({ targets: { ...targets, [tab.id]: [...targets[tab.id] ?? [], target] } }));
  showTab(key, tab);
}

function showTab(key: string, tab: PanelTab): void {
  updatePlace(key, ({ tabs }) => ({ open: true, active: tab.id, tabs: tabs.some(item => item.id === tab.id) ? tabs : [...tabs, tab] }));
  usePanels.setState({ panelFirst: true });
}

export function canOpenRequests(state: AppState, sessionId: string): boolean {
  // 侧聊也有用量弹层，右侧面板却只跟随选中的任务。
  if (state.selectedId !== sessionId) return false;
  const host = sessionHost(state, sessionId);
  if (host?.connection.status !== "open" || !host.features.pluginPanels) return false;
  const plugin = host.plugins.find(({ manifest }) => manifest.id === "requests");
  return !!plugin?.builtin && plugin.enabled && plugin.status !== "failed" && panelOf(plugin, "requests")?.kind === "web";
}

/** 传会话 ID 只打开面板，传用量记录再定位到那次请求。 */
export function openRequests(source: string | UsageRecord): boolean {
  const sessionId = typeof source === "string" ? source : source.sessionId;
  if (!canOpenRequests(useApp.getState(), sessionId)) return false;
  openPanel("requests", "requests", {
    target: typeof source === "string" ? undefined : { type: "request", sessionId, runId: source.runId, at: source.request.at },
  });
  return true;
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
export const useViewBadge = (hostId: string, view?: ViewRef) => useApp((state) => view && listContent(state, hostId, view)?.badge);

/** 能打开这类内容的面板，没有时返回 undefined。 */
export function openerFor(state: AppState, type: PluginLink["type"]): PanelOption | undefined {
  const place = placeOf(state);
  const session = placeSession(state, place);
  return enabledPanels(composerHost(state)).find(({ plugin, panel }) => !missing({ plugin, panel }, place, session) &&
    plugin.manifest.contributes.openers?.some((opener) => opener.panel === panel.id && opener.accepts.some((kind) => kind === type)));
}

/** 只有回复里的 HTML 文件链接直达运行视图，带行号的链接和过程行仍打开源码。 */
export function replyFileTarget(state: AppState, sessionId: string, file: PluginFileLink): PluginFileLink | PluginArtifactFileLink {
  const host = sessionHost(state, sessionId);
  if (state.selectedId === sessionId && file.line === undefined && /\.html?$/i.test(file.path) &&
      (host?.features.artifactFiles || host?.relayTier === "ordinary")) {
    return { type: "artifactFile", path: file.path };
  }
  return file;
}

/** 面板跟随对话，笔记和快照按各自所在电脑读取。 */
export function openNotePanel(hostId: string, noteId: string, title: string) {
  const place = currentPlace();
  const existing = usePanels.getState().places[place.key]?.tabs.find(tab => "noteId" in tab && tab.hostId === hostId && tab.noteId === noteId);
  showTab(place.key, existing ?? { id: crypto.randomUUID(), hostId, noteId, title });
}

export function openSnapshot(hostId: string, artifactId: string, title: string, version?: number) {
  const place = currentPlace();
  updatePlace(place.key, ({ tabs }) => {
    const tab = tabs.find(t => "artifactId" in t && t.hostId === hostId && t.artifactId === artifactId);
    const next = { id: tab?.id ?? crypto.randomUUID(), hostId, artifactId, version, title };
    return { open: true, active: next.id, tabs: tab ? tabs.map(t => t === tab ? next : t) : [...tabs, next] };
  });
  usePanels.setState({ panelFirst: true });
}

function openArtifact({ path, projectId }: PluginArtifactFileLink, hostId: string): boolean {
  const place = currentPlace();
  if (hostId !== place.hostId || !validArtifactPath(path) || !/\.html?$/i.test(path)) return false;
  if (projectId !== undefined && place.sessionId && !managedProjects(useApp.getState())?.some(project => project.id === projectId)) return false;
  const { key } = place;
  const { tabs } = placeStateOf(useApp.getState(), usePanels.getState().places, key);
  const existing = tabs.find(tab => tab.entryPath === path && tab.projectId === projectId);
  showTab(key, existing ?? { id: crypto.randomUUID(), entryPath: path, title: path.split("/").at(-1)!, projectId });
  return true;
}

/** 定位第一行让文件面板直接显示 HTML 源码，保留 Domo 选中的项目。 */
export function openArtifactSource({ entryPath, projectId }: ArtifactTab): boolean {
  const opener = openerFor(useApp.getState(), "file");
  if (!opener) return false;
  openPanel(opener.plugin.manifest.id, opener.panel.id, { projectId, target: { type: "file", path: entryPath, line: 1 } });
  return true;
}

/** 打开任务、文件、改动或网址，任务按 hostId 所在的电脑找。没有面板能打开文件或改动时返回 false。 */
export function openTarget(target: PluginLink, hostId = currentPlace().hostId): boolean {
  if (target.type === "artifactFile") return openArtifact(target, hostId);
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

function releaseTab(place: Place, tab: PanelTab): void {
  if (tab.pluginId === undefined) return;
  const live = livePanels.get(tab.id);
  const { pluginId, viewId, state } = tab;
  const { hostId } = place;
  if (live) live.closing = true;
  void sendClosed({ hostId, command: { type: "OpenPluginPanel", pluginId, viewId, ...panelContext(place, tab), state } }, live?.opened);
  usePanels.setState(({ badges, targets }) => ({ badges: without(badges, tab.id), targets: without(targets, tab.id) }));
}

export function closeTab(place: Place, tab: PanelTab): void {
  releaseTab(place, tab);
  updatePlace(place.key, ({ tabs, active }) => {
    const at = tabs.findIndex((item) => item.id === tab.id);
    if (at < 0) return {};
    const rest = tabs.toSpliced(at, 1);
    if (!rest.length) return { tabs: rest, active: undefined, open: false };
    return { tabs: rest, active: active === tab.id ? (rest[at] ?? rest.at(-1))?.id : active };
  });
  if (!usePanels.getState().places[place.key]!.open && currentPlace().key === place.key) {
    usePanels.setState({ panelFirst: false, maximized: false });
  }
}

/** 把总管里的一个面板换到另一个项目：原来的关掉，在同一位置重新打开。 */
export function switchProject(place: Place, tab: PanelTab, projectId: string | undefined): void {
  if (tab.pluginId === undefined) return;
  const at = usePanels.getState().places[place.key]!.tabs.findIndex(item => item.id === tab.id);
  if (at < 0) return;
  const { pluginId, viewId } = tab;
  releaseTab(place, tab);
  const next = { id: crypto.randomUUID(), pluginId, viewId, projectId };
  updatePlace(place.key, ({ tabs }) => ({ active: next.id, tabs: tabs.toSpliced(at, 1, next) }));
}

/** 会话被永久删除后清理其已保存的面板标签与徽标状态。 */
export function dropPanelSessions(ids: Set<string>): void {
  usePanels.setState(({ places, badges, targets }) => {
    let changed = false;
    const nextPlaces = { ...places };
    const nextBadges = { ...badges };
    const nextTargets = { ...targets };
    for (const id of ids) {
      for (const key of [id, `topic:${id}`]) {
        const place = nextPlaces[key];
        if (!place) continue;
        changed = true;
        for (const tab of place.tabs) {
          delete nextBadges[tab.id];
          delete nextTargets[tab.id];
        }
        delete nextPlaces[key];
      }
    }
    return changed ? { places: nextPlaces, badges: nextBadges, targets: nextTargets } : {};
  });
}
