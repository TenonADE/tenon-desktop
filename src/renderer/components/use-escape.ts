import { useEffect } from "react";

const OVERLAY = '[role="dialog"][data-open]:not([aria-modal="false"]), [role="menu"], [role="listbox"]';
const CLOSED = "[hidden], [inert], [data-closed], [data-ending-style]";

/** 页面级 Esc：没有打开的弹层、菜单或列表时触发（忽略已隐藏、inert 或正在关闭的弹层）。 */
export function useEscape(onEscape: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if ([...document.querySelectorAll(OVERLAY)].some((node) => !node.closest(CLOSED))) return;
      onEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onEscape]);
}
