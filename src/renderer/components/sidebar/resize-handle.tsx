import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useT } from "@/i18n";
import { RAIL, SIDEBAR, useShell } from "@/state/shell";
import { isFullPage, useApp } from "@/state/store";

/** 主区至少留 420，加上右侧面板的间距 8。与 app-shell 里 --side 的上限一致。 */
export const MAIN_SPACE = 428;

const clamp = (width: number) => Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, window.innerWidth - MAIN_SPACE, width));

/** 侧栏与主区之间的拖拽条：拖动改宽度，拖到不足最小值的一半时收起，双击复位，方向键微调。 */
export function ResizeHandle() {
  const t = useT();
  const width = useShell((state) => state.width);
  const open = useShell((state) => state.open);
  const full = useApp(isFullPage);
  const before = useRef(width);
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    // 拖到收起时会先经过最小宽度，展开后应回到拖动前的宽度。
    if (event.clientX < SIDEBAR.min / 2) useShell.setState({ open: false, dragging: true, width: before.current });
    else useShell.setState({ open: true, dragging: true, width: clamp(event.clientX) });
  };
  const nudge = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -10, ArrowRight: 10 }[event.key];
    if (!step) return;
    event.preventDefault();
    useShell.setState({ open: true, width: clamp(width + step) });
  };
  if (full) return null;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("sidebar.resize")}
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        before.current = width;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
      onLostPointerCapture={() => useShell.setState({ dragging: false })}
      onDoubleClick={() => useShell.setState({ open: true, width: SIDEBAR.initial })}
      onKeyDown={nudge}
      className="no-drag group absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none outline-none"
      style={{ left: open ? "var(--side)" : RAIL }}
    >
      <span className="absolute inset-y-0 left-1/2 w-px bg-linear-to-b from-transparent via-link via-50% to-transparent opacity-0 transition-opacity group-hover:opacity-80 group-focus-visible:opacity-100 group-active:opacity-100" />
    </div>
  );
}
