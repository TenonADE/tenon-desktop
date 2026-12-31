import type { CanvasLayout, CanvasPage } from "@tenonade/protocol";

type Page = Required<CanvasPage>;
type Point = { x: number; y: number };
export type View = Point & { scale: number };
export type Size = { width: number; height: number };

export function arrangePages(layout: CanvasLayout): Page[] {
  const columns = Math.ceil(Math.sqrt(layout.pages.length));
  let x = 0, y = 0, rowHeight = 0;
  return layout.pages.map(({ width = 1280, height = 800, ...page }, index) => {
    if (index && index % columns === 0) {
      x = 0;
      y += rowHeight + 80;
      rowHeight = 0;
    }
    const placed = { ...page, width, height, x: page.x ?? x, y: page.y ?? y };
    x += width + 80;
    rowHeight = Math.max(rowHeight, height);
    return placed;
  });
}

export function fitPages(pages: Page[], size: Size): View {
  const left = Math.min(...pages.map(p => p.x));
  const top = Math.min(...pages.map(p => p.y));
  const right = Math.max(...pages.map(p => p.x + p.width));
  const bottom = Math.max(...pages.map(p => p.y + p.height));
  // 两侧留 24px，上下为标题和工具条留位置。超大布局仅在全览时允许小于 10%。
  const scale = Math.min(2, Math.max(1, size.width - 48) / (right - left), Math.max(1, size.height - 104) / (bottom - top));
  return { scale, x: (size.width - (left + right) * scale) / 2, y: (size.height - (top + bottom) * scale) / 2 - 8 };
}

export function zoomAt(view: View, point: Point, target: number): View {
  if (target <= view.scale && view.scale <= 0.1) return view;
  const scale = Math.max(0.1, Math.min(2, target));
  const ratio = scale / view.scale;
  return { scale, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}

export function visiblePages(pages: Page[], view: View, size: Size): Page[] {
  // 右栏收起或切换到其他标签页时，组件仍然挂载。
  if (!size.width || !size.height) return [];
  const left = -view.x / view.scale, top = -view.y / view.scale;
  const right = (size.width - view.x) / view.scale, bottom = (size.height - view.y) / view.scale;
  const distance = (p: Page) => Math.hypot(2 * p.x + p.width - left - right, 2 * p.y + p.height - top - bottom);
  return pages.filter(p => p.x < right && p.x + p.width > left && p.y < bottom && p.y + p.height > top)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 6);
}
