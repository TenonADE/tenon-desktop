// 左侧栏、主区和右侧边栏怎么分窗口的宽度。对话始终留得下，或者能一步回去。
import { useSyncExternalStore } from "react";
import { currentPlace, PANEL_WIDTH, placeStateOf, updatePlace, usePanels } from "./panels";
import { MAIN_SPACE, RAIL, SIDEBAR, useShell } from "./shell";
import { isFullPage, useApp } from "./store";

/** 右侧边栏和主区、窗口边缘的间距。 */
export const MARGIN = 8;

interface Wanted {
  window: number;
  /** 用户想要的状态，放不下时才让。 */
  sidebar: boolean;
  side: number;
  panel: boolean;
  panelWidth: number;
  /** 放不下时先留右侧边栏，否则先留侧栏。 */
  panelFirst: boolean;
  maximized: boolean;
}

export interface Layout {
  sidebar: boolean;
  /** full 盖住对话，只留标题栏。 */
  panel: "hidden" | "docked" | "full";
  /** 并排放不下，只能占满。 */
  narrow: boolean;
  width: number;
  max: number;
}

/** 三栏放不下时，后打开的留下：先收起侧栏，还不够时右侧边栏占满主区。 */
export function arrange({ window, sidebar, side, panel, panelWidth, panelFirst, maximized }: Wanted): Layout {
  const beside = (left: number) => window - left - MAIN_SPACE - MARGIN;
  const left = sidebar ? Math.max(SIDEBAR.min, Math.min(side, window - MAIN_SPACE)) : RAIL;
  const fits = beside(left) >= PANEL_WIDTH.min;
  const max = beside(fits ? left : RAIL);
  const narrow = max < PANEL_WIDTH.min;
  const width = Math.max(PANEL_WIDTH.min, Math.min(panelWidth, max));
  if (!panel || (!fits && !panelFirst)) return { sidebar, panel: "hidden", narrow, width, max };
  return { sidebar: sidebar && fits, panel: narrow || maximized ? "full" : "docked", narrow, width, max };
}

function currentLayout(): Layout {
  const app = useApp.getState();
  const { open, width: side } = useShell.getState();
  const { panelFirst, maximized } = usePanels.getState();
  const place = placeStateOf(app, usePanels.getState().places, currentPlace().key);
  return arrange({
    window: window.innerWidth, sidebar: open && !isFullPage(app), side, panel: place.open && !app.page, panelWidth: place.width, panelFirst, maximized,
  });
}

function subscribe(change: () => void): () => void {
  const stops = [useApp.subscribe(change), useShell.subscribe(change), usePanels.subscribe(change)];
  window.addEventListener("resize", change);
  return () => {
    for (const stop of stops) stop();
    window.removeEventListener("resize", change);
  };
}

/** 只取一个值，拖动宽度时用不到宽度的组件不重渲染。 */
export const useLayout = <T extends string | number | boolean>(pick: (layout: Layout) => T): T => {
  const value = () => pick(currentLayout());
  return useSyncExternalStore(subscribe, value, value);
}

/** 侧栏是否显示。插件页、插件整页和设置不带侧栏，离开后恢复原来的状态。 */
export const useSidebarOpen = () => useLayout(({ sidebar }) => sidebar);

/** 左侧面板除了图标栏还显示内容：侧栏，或者设置的分类。 */
export function useLeftOpen(): boolean {
  const open = useSidebarOpen();
  const settings = useApp(({ page }) => page === "settings");
  return open || settings;
}

export function toggleSidebar(): void {
  if (isFullPage(useApp.getState())) return;
  useShell.setState({ open: !currentLayout().sidebar, sliding: true });
  usePanels.setState({ panelFirst: false });
}

export function togglePanels(): void {
  if (useApp.getState().page) return;
  const open = currentLayout().panel === "hidden";
  updatePlace(currentPlace().key, () => ({ open }));
  usePanels.setState({ panelFirst: open });
}

/** 右侧边栏占满时回到对话。放得下的话两边并排。 */
export const backToChat = () => usePanels.setState({ maximized: false, panelFirst: false });
