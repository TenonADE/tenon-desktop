// 外壳自己的界面状态：侧栏宽度与收起、查看方式、折叠的分组、项目图标、任务概览，存在本机，重启后保留。
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** 侧栏宽度，含左侧 52 的图标栏。 */
export const SIDEBAR = { min: 289, max: 480, initial: 324 };

interface ShellState {
  width: number;
  open: boolean;
  /** 任务列表按项目还是按状态看。 */
  view: "projects" | "status";
  /** 按状态看时，“已结束”是否展开。 */
  finishedOpen: boolean;
  /** 折叠的分组和父任务，键见 groupKey，父任务用任务 ID，概览的段用 overview:段名。 */
  folded: Record<string, boolean>;
  /** 项目图标：groupKey → 表情。 */
  icons: Record<string, string>;
  /** 点过“再显示 N 个”的分组，只在本次运行里有效。 */
  expanded: Record<string, boolean>;
  dragging: boolean;
  palette: boolean;
  /** 浏览记录弹窗。 */
  history: boolean;
  /** 主区够宽时是否显示任务概览。 */
  overview: boolean;
  /** 打开的任务旁边放不放得下概览，没有打开任务时为 undefined。 */
  overviewSpace?: "wide" | "narrow";
  /** 放不下时，概览的弹层是否打开。 */
  overviewPopup: boolean;
}

export const useShell = create<ShellState>()(persist((): ShellState => ({
  width: SIDEBAR.initial, open: true, view: "projects", finishedOpen: false, folded: {}, icons: {}, expanded: {}, dragging: false, palette: false, history: false,
  overview: true, overviewPopup: false,
}), {
  name: "tenon:shell",
  partialize: ({ width, open, view, finishedOpen, folded, icons, overview }) => ({ width, open, view, finishedOpen, folded, icons, overview }),
}));

/** 项目 ID 只在一台电脑内唯一，加上电脑 ID。 */
export const groupKey = (hostId: string | undefined, id: string) => `${hostId ?? "local"}/${id}`;

export const toggleSidebar = () => useShell.setState(({ open }) => ({ open: !open }));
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
