// 外壳自己的界面状态：侧栏宽度与收起、视图、折叠的分组、项目图标、任务概览、显示哪些电脑，存在本机，重启后保留。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { composerHost, LOCAL_HOST, useApp, type AppState } from "./store";

/** 侧栏宽度，含左侧 52 的图标栏。 */
export const SIDEBAR = { min: 289, max: 480, initial: 324 };

interface ShellState {
  width: number;
  open: boolean;
  /** 任务列表看全部对话，否则按电脑和文件夹分组。 */
  allTasks: boolean;
  /** 折叠的电脑、分组和父任务，键见 groupKey，电脑的 id 部分为空，父任务用任务 ID，总管一组用 agents，概览的段用 overview:段名。 */
  folded: Record<string, boolean>;
  /** 项目图标：groupKey → 表情。 */
  icons: Record<string, string>;
  /** 没勾选显示的电脑。只影响界面列出什么，连接和任务照常。记没勾选的，新添加的电脑就默认显示。 */
  hiddenHosts: string[];
  /** 点过“再显示 N 个”的分组、点开的“需要你”，只在本次运行里有效。 */
  expanded: Record<string, boolean>;
  /** 插件页和各插件整页选了哪台电脑，键为 plugins 或“插件 ID/视图 ID”，只在本次运行里有效。 */
  pageHosts: Record<string, string>;
  dragging: boolean;
  /** 侧栏的变化要不要滑动：收起展开时滑动，进出整页直接切换，免得刚打开的网页还在移动，点不准。 */
  sliding: boolean;
  palette: boolean;
  /** 浏览记录弹窗。 */
  history: boolean;
  /** 添加电脑的弹窗。 */
  addingHost: boolean;
  /** 正要移除的电脑。 */
  removingHost?: string;
  /** 正要移除的项目。 */
  removingProject?: { hostId: string; projectId: string };
  /** 当前任务的设置弹窗。 */
  taskSettings: boolean;
  /** 正在哪台电脑上选目录，用来添加项目。 */
  browsingHost?: string;
  /** 主区够宽时是否显示任务概览。 */
  overview: boolean;
  /** 打开的任务旁边放不放得下概览，没有打开任务时为 undefined。 */
  overviewSpace?: "wide" | "narrow";
  /** 放不下时，概览的弹层是否打开。 */
  overviewPopup: boolean;
}

export const useShell = create<ShellState>()(persist((): ShellState => ({
  width: SIDEBAR.initial, open: true, allTasks: false, folded: {}, icons: {}, hiddenHosts: [], expanded: {}, pageHosts: {}, dragging: false, sliding: false,
  palette: false, history: false, addingHost: false, taskSettings: false,
  overview: true, overviewPopup: false,
}), {
  name: "tenon:shell",
  partialize: ({ width, open, allTasks, folded, icons, hiddenHosts, overview }) => ({ width, open, allTasks, folded, icons, hiddenHosts, overview }),
}));

/** 项目 ID 只在一台电脑内唯一，加上电脑 ID。 */
export const groupKey = (hostId: string | undefined, id: string) => `${hostId ?? "local"}/${id}`;

/** 侧栏是否显示。插件页、插件整页和设置不带侧栏，离开后恢复原来的状态。 */
export function useSidebarOpen(): boolean {
  const open = useShell((state) => state.open);
  const page = useApp((state) => state.page);
  return open && !page;
}

export function toggleSidebar(): void {
  if (!useApp.getState().page) useShell.setState(({ open }) => ({ open: !open, sliding: true }));
}

useApp.subscribe(({ page }, before) => {
  if (page !== before.page) useShell.setState({ sliding: false });
});

/** 勾选显示的电脑，本机在最前。至少有一台，都没勾选时算本机。 */
export function shownHostIds(hosts: AppState["hosts"], hidden = useShell.getState().hiddenHosts): string[] {
  const ids = Object.keys(hosts).filter((id) => !hidden.includes(id));
  return ids.length ? ids : [LOCAL_HOST];
}

export function useShownHosts(): string[] {
  const hidden = useShell((state) => state.hiddenHosts);
  return useApp(useShallow((state) => shownHostIds(state.hosts, hidden)));
}

/** 勾选或取消一台电脑，最后一台不能取消。 */
export function showHost(id: string, on: boolean): void {
  const { hosts } = useApp.getState();
  const before = shownHostIds(hosts);
  const shown = on ? [...before, id] : before.filter((item) => item !== id);
  if (!shown.length) return;
  // 还没读到的电脑保持原样。
  useShell.setState(({ hiddenHosts }) => ({
    hiddenHosts: [...hiddenHosts.filter((item) => !hosts[item]), ...Object.keys(hosts).filter((item) => !shown.includes(item))],
  }));
}

/** 电脑移除后忘掉它的勾选，再添加时默认显示。剩下的都没勾选时，本机改为勾选。 */
export function forgetHost(id: string): void {
  const rest = useShell.getState().hiddenHosts.filter((item) => item !== id);
  const none = Object.keys(useApp.getState().hosts).every((item) => rest.includes(item));
  useShell.setState({ hiddenHosts: none ? rest.filter((item) => item !== LOCAL_HOST) : rest });
}

/** 在 ids 里选一台：picked 优先，其次第一台在线的。 */
export const chooseHost = (hosts: AppState["hosts"], ids: string[], picked: string | undefined): string | undefined =>
  ids.find((id) => id === picked) ?? ids.find((id) => hosts[id]?.connection.status === "open") ?? ids[0];

/** 新任务放在哪台电脑：当前任务或草稿所在的那台，它没勾选显示时换成勾选了的。 */
export const startHostId = (state: AppState, shown = shownHostIds(state.hosts)): string => chooseHost(state.hosts, shown, composerHost(state).id)!;

export const pickPageHost = (key: string, hostId: string) => useShell.setState(({ pageHosts }) => ({ pageHosts: { ...pageHosts, [key]: hostId } }));
export const toggleFolded = (key: string) => useShell.setState(({ folded }) => ({ folded: { ...folded, [key]: !folded[key] } }));
export const toggleExpanded = (key: string) => useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: !expanded[key] } }));

export function setOverviewSpace(overviewSpace: ShellState["overviewSpace"]): void {
  if (useShell.getState().overviewSpace !== overviewSpace) useShell.setState({ overviewSpace, overviewPopup: false });
}

/** 放得下时显示或隐藏概览并记住，放不下时开关弹层。 */
export const toggleOverview = () => useShell.setState(({ overviewSpace, overview, overviewPopup }) =>
  overviewSpace === "wide" ? { overview: !overview } : { overviewPopup: overviewSpace === "narrow" && !overviewPopup });

export function setIcon(key: string, icon: string | undefined): void {
  useShell.setState(({ icons }) => {
    const { [key]: _, ...others } = icons;
    return { icons: icon ? { ...others, [key]: icon } : others };
  });
}
