import { useEffect } from "react";
import { isMac } from "@/lib/shortcuts";
import { newDraft, setPage } from "@/state/actions";
import { goBack, goForward } from "@/state/navigation";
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
};

/** 全局快捷键，输入框聚焦时也有效。有对话框时只认再按一次 ⌘K 关闭命令面板。 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = (event.shiftKey ? "⇧" : "") + event.key.toLowerCase();
      const run = actions[key];
      if (!run || event.altKey || event.metaKey !== isMac || event.ctrlKey === isMac) return;
      event.preventDefault();
      if (key === "k" && useShell.getState().palette) useShell.setState({ palette: false });
      // 通知也是 dialog 角色，但不是模态的；正在关闭的不算。
      else if (!document.querySelector('[role="dialog"][data-open]:not([aria-modal="false"])')) run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
