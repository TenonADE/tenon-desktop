// 外壳自己的界面状态：侧栏宽度与收起、视图、折叠的分组、项目图标、任务概览，存在本机，重启后保留。
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** 侧栏宽度，含左侧 52 的图标栏。 */
export const SIDEBAR = { min: 289, max: 480, initial: 324 };

interface ShellState {
  width: number;
  open: boolean;
  /** 任务列表看全部对话，否则按电脑和文件夹分组。 */
  allTasks: boolean;
  /** 折叠的电脑、分组和父任务，键见 groupKey，电脑的 id 部分为空，父任务用任务 ID，概览的段用 overview:段名。 */
  folded: Record<string, boolean>;
  /** 项目图标：groupKey → 表情。 */
  icons: Record<string, string>;
  /** 点过“再显示 N 个”的分组、点开的“需要你”，只在本次运行里有效。 */
  expanded: Record<string, boolean>;
  dragging: boolean;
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
  width: SIDEBAR.initial, open: true, allTasks: false, folded: {}, icons: {}, expanded: {}, dragging: false,
  palette: false, history: false, addingHost: false, taskSettings: false,
  overview: true, overviewPopup: false,
}), {
  name: "tenon:shell",
  partialize: ({ width, open, allTasks, folded, icons, overview }) => ({ width, open, allTasks, folded, icons, overview }),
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
