// 一个任务的消息流里各行共用的东西：任务 ID、项目目录、展开状态和展开收起时稳住滚动位置。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ToolItem } from "@tenonade/protocol";
import { createContext, useContext, type ReactNode } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/cn";
import { sessionHost, sessionProject, useApp, useSlice } from "@/state/store";

interface ThreadScope {
  sessionId: string;
  /** 展开、收起时暂停贴底，避免动画中途滚走点的那一行。 */
  hold(reason: "expand" | "collapse"): void;
  /** 打开对话后进行过的轮次，它们的长代码不折叠。 */
  liveTurns: readonly string[];
}

export const ThreadContext = createContext<ThreadScope>({ sessionId: "", hold: () => {}, liveTurns: [] });

/** 展开过的内容，键见 setExpanded。虚拟列表会卸载滚出去的行，切换任务也会重建消息流，所以不放在组件里。 */
const useOpened = create<Record<string, boolean>>(() => ({}));

export const setExpanded = (sessionId: string, id: string, open: boolean) => useOpened.setState({ [`${sessionId}/${id}`]: open });

export const useOpenedRow = (sessionId: string, id: string, initial = false) => useOpened((state) => state[`${sessionId}/${id}`] ?? initial);

export function useExpanded(id: string, initial = false) {
  const { sessionId, hold } = useContext(ThreadContext);
  const open = useOpenedRow(sessionId, id, initial);
  const change = (next: boolean) => {
    hold(next ? "expand" : "collapse");
    setExpanded(sessionId, id, next);
  };
  return [open, change] as const;
}

/** 正在显示的消息流，由它挂载时登记，概览用来跳到某一步。 */
export const feed: { reveal?(stepId: string): void } = {};

/** 会话所在项目的目录，用来把文件显示成相对路径。 */
export const useProjectRoot = (sessionId: string) => useApp((state) =>
  state.sessions[sessionId]?.session?.workspace?.path ?? sessionProject(state, sessionId)?.path);

/** 只在当前电脑上找同仓库的其他工作树，工作目录排第一，供 Git 链接单独判断。 */
export function useFileRoots(sessionId: string) {
  const root = useProjectRoot(sessionId);
  return useApp(useShallow(state => {
    if (!root) return [];
    const project = sessionProject(state, sessionId);
    const repo = project?.repository;
    if (!repo || repo.root !== project.path) return [root];
    const projects = sessionHost(state, sessionId)!.projects;
    return [root, ...projects.filter(p => p.repository?.id === repo.id && p.path === p.repository.root && p.path !== root).map(p => p.path)];
  }));
}

/** 审批所属的工具调用。 */
export const useParentTool = (sessionId: string, itemId: string): ToolItem | undefined => useSlice(sessionId, (slice) => {
  const at = slice.index[itemId];
  const parent = at === undefined ? undefined : slice.items[at];
  return parent?.type === "tool" ? parent : undefined;
});

/** 正在等用户批准的工具调用。 */
export const useAwaiting = (sessionId: string): string[] => useApp(useShallow((state) => {
  const slice = state.sessions[sessionId];
  return slice?.pendingRequests.flatMap((id) => {
    const item = slice.items[slice.index[id]!]!;
    return item.type === "approval" ? [item.parentItemId] : [];
  }) ?? [];
}));

/** 带高度动画的折叠内容，收起后不挂载。放在 Collapsible.Root 里。 */
export function Fold({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Collapsible.Panel
      className={cn(
        "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-expand data-[ending-style]:h-0 data-[ending-style]:opacity-0 data-[starting-style]:h-0 data-[starting-style]:opacity-0",
        className,
      )}
    >
      {children}
    </Collapsible.Panel>
  );
}
