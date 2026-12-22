import { useEffect } from "react";
import { isMac } from "@/lib/shortcuts";
import { newDraft, setPage } from "@/state/actions";
import { goBack, goForward } from "@/state/navigation";
import { togglePanels } from "@/state/panels";
import { toggleOverview, toggleSidebar, useShell } from "@/state/shell";

const actions: Record<string, () => void> = {
  n: () => newDraft(),
  b: toggleSidebar,
  k: () => useShell.setState({ palette: true }),
  ",": () => setPage("settings"),
  "⇧o": toggleOverview,
  "[": goBack,
  "]": goForward,
  "⇧h": () => useShell.setState({ history: true }),
  "\\": togglePanels,
};

/** 面板网页会拦下这些键转给桌面端。Windows 和 Linux 的 Ctrl 组合键在终端里另有用处，只留必要的几个。 */
export const PANEL_SHORTCUTS = isMac ? Object.keys(actions) : ["\\", "k", "b"];

/** 返回 false 表示不是全局快捷键。有对话框时只认再按一次 ⌘K 关闭命令面板。 */
export function runShortcut(key: string): boolean {
  const run = actions[key];
  if (!run) return false;
  if (key === "k" && useShell.getState().palette) useShell.setState({ palette: false });
  // 通知也是 dialog 角色，但不是模态的；正在关闭的不算。
  else if (!document.querySelector('[role="dialog"][data-open]:not([aria-modal="false"])')) run();
  return true;
}

/** 全局快捷键，输入框聚焦时也有效。 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey !== isMac || event.ctrlKey === isMac) return;
      // 中文输入法下反斜杠的 key 是顿号。
      if (runShortcut((event.shiftKey ? "⇧" : "") + (event.code === "Backslash" ? "\\" : event.key.toLowerCase()))) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
