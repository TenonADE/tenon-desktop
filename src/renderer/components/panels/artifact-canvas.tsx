import type { CanvasLayout, CanvasPage } from "@tenonade/protocol";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ArrowLeftIcon, ArrowsInSimpleIcon, ArrowsOutSimpleIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { setArtifactActive } from "@/lib/artifact-host";
import { useWindowVisible } from "@/lib/preview-pool";
import { arrangePages, fitPages, visiblePages, zoomAt, type View } from "@/lib/canvas-view";

// 短暂掠过的页面不启动。只要还在前六张里，平移、缩放和排序都不会重建 iframe。
function Preview({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 100);
    return () => clearTimeout(timer);
  }, []);
  return ready ? children : null;
}

export function ArtifactCanvas({ openId, layout, renderPage }: {
  openId: string; layout: CanvasLayout; renderPage: (page: CanvasPage, preview: boolean) => ReactNode;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [selected, select] = useState<CanvasPage>();
  const pages = useMemo(() => arrangePages(layout), [layout]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [manual, move] = useState<View>();
  const fit = useMemo(() => fitPages(pages, size), [pages, size]);
  const view = manual ?? fit;
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry!.contentRect));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);

  const shown = useWindowVisible();
  const active = shown || !!selected;
  useLayoutEffect(() => setArtifactActive(openId, active), [openId, active]);
  const visible = shown && !selected ? visiblePages(pages, view, size) : [];

  const wheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    const { left, top } = root.current!.getBoundingClientRect();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? size.height : 1;
    const dx = event.deltaX * unit, dy = event.deltaY * unit;
    // Chromium 将触控板捏合转换为带 Ctrl 的滚轮事件。
    move(previous => {
      const current = previous ?? fit;
      return event.metaKey || event.ctrlKey
        ? zoomAt(current, { x: event.clientX - left, y: event.clientY - top }, current.scale * Math.exp(-dy / 100))
        : { ...current, x: current.x - dx, y: current.y - dy };
    });
  });

  useEffect(() => {
    const node = root.current!;
    if (!selected) {
      node.addEventListener("wheel", wheel, { passive: false });
      return () => node.removeEventListener("wheel", wheel);
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      const focus = document.activeElement;
      // 点工作台弹窗的空白处时，焦点会落在弹窗本身。
      if (!focus || (!node.contains(focus) && focus !== node.closest('[role="dialog"]'))) return;
      event.preventDefault();
      event.stopPropagation();
      select(undefined);
    };
    window.addEventListener("keydown", escape, true);
    const unsubscribe = window.tenon?.onArtifactEscape(() => {
      if (node.contains(document.activeElement)) select(undefined);
    });
    return () => {
      window.removeEventListener("keydown", escape, true);
      unsubscribe?.();
    };
  }, [selected]);

  const zoom = (factor: number) => move(zoomAt(view, { x: size.width / 2, y: size.height / 2 }, view.scale * factor));
  return <div ref={root} className="relative flex size-full flex-col overflow-clip bg-sunken">
    {selected ? <>
      <div className="flex shrink-0 items-center gap-2 border-b border-line-subtle bg-card px-2 py-1 text-meta">
        <Button autoFocus variant="ghost" size="sm" onClick={() => select(undefined)}><ArrowLeftIcon />{t("artifacts.back")}</Button>
        <span className="truncate font-medium">{selected.title}</span>
      </div>
      <div className="min-h-0 flex-1">{renderPage(selected, false)}</div>
    </> : <>
      <div className="absolute inset-0 touch-none cursor-grab select-none active:cursor-grabbing"
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
        }}
        onPointerMove={e => {
          const start = drag.current;
          if (!start || !e.isPrimary || !(e.target as HTMLElement).hasPointerCapture(e.pointerId)) return;
          const dx = e.clientX - start.x, dy = e.clientY - start.y;
          if (!start.moved && Math.hypot(dx, dy) < 4) return;
          start.moved = true;
          move({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
        }}
        onPointerCancel={() => { drag.current = null; }}>
        {pages.map(page => {
          const { x, y, width, height, title, path } = page;
          const loaded = visible.includes(page);
          return <div key={path} className="absolute rounded-sm bg-raised shadow-2"
            style={{ left: view.x + x * view.scale, top: view.y + y * view.scale, width: width * view.scale, height: height * view.scale }}>
            {loaded ? <div className="pointer-events-none origin-top-left overflow-hidden rounded-sm"
              style={{ width, height, transform: `scale(${view.scale})` }}>
              <Preview>{renderPage(page, true)}</Preview>
            </div> : <div className="grid size-full place-items-center overflow-hidden text-meta text-fg-muted">
              <span className="max-w-full truncate px-2">{title}</span>
            </div>}
            <button type="button" title={title} className="absolute inset-0 cursor-pointer rounded-sm text-left text-meta font-medium text-fg-muted outline-none hover:text-link hover:ring-2 hover:ring-link focus-visible:ring-2 focus-visible:ring-focus active:cursor-grabbing"
              onClick={e => { if (!e.detail || !drag.current?.moved) select(page); }}>
              <span className="absolute bottom-full left-0 w-full truncate leading-tight" style={{ paddingBottom: Math.min(6, view.scale * 12) }}>{title}</span>
            </button>
          </div>;
        })}
      </div>
      <div className="absolute right-3 bottom-3 flex items-center gap-1 rounded-full bg-popover p-1 shadow-popover">
        <Button variant="ghost" size="icon" title={t("menu.zoomOut")} aria-label={t("menu.zoomOut")} disabled={view.scale <= 0.1} onClick={() => zoom(0.8)}><ArrowsInSimpleIcon /></Button>
        <span className="w-11 text-center text-meta tabular-nums">{view.scale < 0.01 ? "<1" : Math.round(view.scale * 100)}%</span>
        <Button variant="ghost" size="icon" title={t("menu.zoomIn")} aria-label={t("menu.zoomIn")} disabled={view.scale >= 2} onClick={() => zoom(1.25)}><ArrowsOutSimpleIcon /></Button>
        <Button variant="ghost" size="sm" onClick={() => move(undefined)}>{t("artifacts.fit")}</Button>
      </div>
    </>}
  </div>;
}
