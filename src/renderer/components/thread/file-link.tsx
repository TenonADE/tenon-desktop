// 对话里的文件名：点开文件面板或 Git 面板。
import type { PluginLink } from "@tenonade/protocol";
import { useContext, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { openerFor, openTarget } from "@/state/panels";
import { useApp, useSlice } from "@/state/store";
import { ThreadContext } from "./scope";

type FileTarget = Extract<PluginLink, { type: "file" | "diff" }>;

/** 这个任务里有没有面板能打开这类内容。没有时不显示成链接。 */
export function useCanOpen(type: FileTarget["type"]): boolean {
  const { sessionId } = useContext(ThreadContext);
  return useApp((state) => !!sessionId && !!openerFor(state, type));
}

export function FileLink({ target, className, children }: { target: FileTarget; className?: string; children: ReactNode }) {
  const { sessionId } = useContext(ThreadContext);
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  return (
    <a
      href="#" title={target.type === "file" && target.line ? `${target.path}:${target.line}` : target.path}
      onClick={(event) => {
        event.preventDefault();
        openTarget(target, hostId);
      }}
      className={cn("rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-focus", className)}
    >
      {children}
    </a>
  );
}

/** 列表行里的文件名，平时和文字一样，悬停时加下划线。relative 让它盖在整行的展开按钮上面，见 RowTrigger。 */
export const rowLinkClass = "relative hover:text-fg hover:underline underline-offset-2";
