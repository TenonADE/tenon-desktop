// 外壳自己的界面状态：侧栏宽度与收起、视图、折叠的分组、任务概览、显示哪些电脑，存在本机，重启后保留。
import type { Group, UpdateGroup } from "@tenonade/protocol";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import type { RecentRange } from "../lib/sidebar-groups";
import { composerHost, LOCAL_HOST, useApp, type AppState } from "./store";

/** 左侧栏的右边缘，含 52 的图标栏。 */
export const SIDEBAR = { min: 308, max: 544, initial: 308 };
/** 收起侧栏后只剩图标栏时的右边缘。 */
export const RAIL = 52;
/** 主区至少留 420，加上右侧面板的间距 8。与 app-shell 里 --side 的上限一致。 */
export const MAIN_SPACE = 428;

export type SettingsSection = "general" | "appearance" | "shortcuts" | "updates" | "computers" | "assistant" | "partners" | "delegation" | "logs";

/** 设置页里的二级详情页定位。 */
export type SettingsDetail =
  | { section: "assistant"; kind: "runtime"; runtimeId: string }
  | { section: "assistant"; kind: "naming" }
  | { section: "assistant"; kind: "suggestion" }
  /** 省略 partnerId 时是新建。 */
  | { section: "partners"; kind: "partner"; partnerId?: string }
  | { section: "computers"; kind: "computer"; id: string };

/** 把 hostId 上的几个项目移到 group，null 是移出；或者解散一个项目分组。 */
export type ProjectMove = { hostId: string; projectIds: string[]; group: Group | null } | { dissolve: string };

interface ShellState {
  width: number;
  open: boolean;
  /** 侧栏显示状态视图，否则按项目。 */
  activity: boolean;
  notifications: boolean;
  /** 状态视图的“最近”从什么时候算起。 */
  recentRange: RecentRange;
  /** 折叠的电脑、项目、分组和父任务，键见 groupKey，电脑的 id 部分为空，项目分组用 group:分组 ID，对话分组再接在所在的项目或项目分组后面，父任务用任务 ID，概览的段用 overview:段名。 */
  folded: Record<string, boolean>;
  /** 没勾选显示的电脑。只影响界面列出什么，连接和任务照常。记没勾选的，新添加的电脑就默认显示。 */
  hiddenHosts: string[];
  /** 点过“再显示 N 个”的分组、点开的“需要你”、展开的话题（topics:总管 ID）、状态视图里展开的父任务，仅项目行跨重启保留。 */
  expanded: Record<string, boolean>;
  /** 侧栏底部展开的一项，一次只展开一个，只在本次运行里有效。 */
  foot?: "later" | "earlier";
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
  invitingHost?: boolean;
  /** 正要移除的电脑。 */
  removingHost?: string;
  /** 正要移除的项目。 */
  removingProject?: { hostId: string; projectId: string };
  importing?: { hostId: string; projectId: string };
  /** 正在新建 Domo，放在哪台电脑。 */
  newAgent?: string;
  /** 正在改名称和图标的电脑，带 projectId 时是它上面的项目。 */
  editing?: { hostId: string; projectId?: string };
  /** 正在给分组起名：已有的分组改名，或名字定下后把一个对话、几个项目加进新分组。 */
  naming?: { list: UpdateGroup["list"]; group: Group } | { sessionId: string } | { hostId: string; projectIds: string[] };
  /** 会让对话退出对话分组，等用户确认的项目调整。 */
  moving?: ProjectMove;
  /** 还有后台命令在跑，等用户确认停止并归档的对话。 */
  archiving?: string[];
  /** 正在给哪些对话自选提醒时间。 */
  snoozing?: string[];
  /** 设置页选中的分类，离开后再打开仍是它，只在本次运行里有效。 */
  settings: SettingsSection;
  /** 设置页“后台服务”区域选中的电脑，只在本次运行里有效。 */
  settingsHost: string;
  /** 设置页当前钻入的二级详情页，切分类或切电脑时清空。 */
  settingsDetail?: SettingsDetail;
  /** 打开设置页时直接定位到这台电脑的“总管自动整理对话”。 */
  tidyHost?: string;
  /** 正在哪台电脑上选目录，用来添加项目。 */
  browsingHost?: string;
  /** 关掉了快满提醒的话题。 */
  quietTopics: Record<string, boolean>;
  /** 主区够宽时是否显示任务概览。 */
  overview: boolean;
  /** 打开的任务旁边放不放得下概览，没有打开任务时为 undefined。 */
  overviewSpace?: "wide" | "narrow";
  /** 放不下时，概览的弹层是否打开。 */
  overviewPopup: boolean;
}

export const useShell = create<ShellState>()(persist((): ShellState => ({
  width: SIDEBAR.initial, open: true, activity: false, notifications: false, recentRange: "today", folded: {}, hiddenHosts: [], expanded: {}, pageHosts: {}, dragging: false, sliding: false,
  palette: false, history: false, addingHost: false, settings: "general", settingsHost: LOCAL_HOST, quietTopics: {},
  overview: true, overviewPopup: false,
}), {
  name: "tenon:shell",
  // v0 到 v1 按当时的默认宽度差（388 − 324）换算，后续调整默认宽度不影响旧记录。
  version: 1,
  migrate: (saved) => {
    const state = saved as ShellState;
    return { ...state, width: state.width + 64 };
  },
  partialize: ({ width, open, activity, notifications, recentRange, folded, hiddenHosts, quietTopics, overview, expanded }) => ({
    width, open, activity, notifications, recentRange, folded, hiddenHosts, quietTopics, overview,
    expanded: Object.fromEntries(Object.entries(expanded).filter(([key, value]) => value && key.includes("/"))),
  }),
}));

/** 项目 ID 只在一台电脑内唯一，加上电脑 ID。 */
export const groupKey = (hostId: string | undefined, id: string) => `${hostId ?? "local"}/${id}`;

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
export const toggleFoot = (item: NonNullable<ShellState["foot"]>) => useShell.setState(({ foot }) => ({ foot: foot === item ? undefined : item }));
/** “更早”只在状态视图里有，切回按项目时收起。 */
export const showActivity = (activity: boolean) => useShell.setState(({ foot }) => ({ activity, foot: activity || foot !== "earlier" ? foot : undefined }));
export const toggleExpanded = (key: string) => useShell.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: !expanded[key] } }));

export function setOverviewSpace(overviewSpace: ShellState["overviewSpace"]): void {
  if (useShell.getState().overviewSpace !== overviewSpace) useShell.setState({ overviewSpace, overviewPopup: false });
}

/** 放得下时显示或隐藏概览并记住，放不下时开关弹层。 */
export const toggleOverview = () => useShell.setState(({ overviewSpace, overview, overviewPopup }) =>
  overviewSpace === "wide" ? { overview: !overview } : { overviewPopup: overviewSpace === "narrow" && !overviewPopup });
