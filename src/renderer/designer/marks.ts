// 反馈里的红线对应哪些界面元素。data-src 由 scripts/source-marks.mjs 在构建时写上。
import type { Mark, MarkedElement } from "../../shared/design";

/** 位置都是窗口里的 CSS 像素。 */
export interface Point { x: number; y: number }
export type Stroke = Point[];
interface Box extends Point { width: number; height: number }
export type SnapshotElement = Box & MarkedElement;

/** 组件库渲染的按钮、菜单项和弹层没有 data-src，也记下来，至少有文字和外层的位置。 */
const ELEMENT = '[data-src], button, [role]:not([role="presentation"])';
/** 通知也是 dialog 角色，但不是模态的，不算弹窗。 */
const OVERLAY = '[role="dialog"]:not([aria-modal="false"]), [role="menu"], [role="listbox"]';
const visible = (node: Element) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
/** 面板的网页读不到里面的文字，只有 title。 */
const textOf = (node: Element) => (node.getAttribute("aria-label") || node.textContent?.trim() || node.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 40);
const area = ({ width, height }: Box) => width * height;
const centerOf = ({ x, y, width, height }: Box): Point => ({ x: x + width / 2, y: y + height / 2 });
const holds = (box: Box, { x, y }: Point) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

function intersect(a: Box, b: Box): Box {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y };
}

/** 打开着的弹窗、菜单和列表。 */
const openOverlays = () => [...document.querySelectorAll(OVERLAY)].filter((node) => !node.closest("[data-closed]") && visible(node));

/** 打开着的弹窗、菜单的名称。 */
export const overlayNames = () => openOverlays().map((node) => {
  const label = document.getElementById(node.getAttribute("aria-labelledby")?.split(" ")[0] ?? "");
  return node.getAttribute("aria-label") || (label && textOf(label)) || node.role!;
});

/** 菜单挂在 body 上，到顶后从打开它的按钮接着往外找。 */
const outerOf = (node: Element) => (node.id && document.querySelector(`[aria-controls="${CSS.escape(node.id)}"]`)) || node.parentElement;

function sourcesOf(node: Element): string[] {
  const sources = new Set<string>();
  for (let at: Element | null = node; at && sources.size < 6; at = outerOf(at)) {
    const source = at.getAttribute("data-src");
    if (source) sources.add(source);
  }
  return [...sources];
}

/** 记下此刻看得见的元素。位置只算露出来的部分，滚出容器或被弹窗、菜单盖住的不算。 */
export function snapshotElements(): SnapshotElement[] {
  const screen: Box = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  const clips = new Map<Element, Box>();
  /** 元素的子元素能露出来的范围。 */
  const clipOf = (node: Element | null): Box => {
    if (!node) return screen;
    let clip = clips.get(node);
    if (!clip) {
      clip = outerClip(node);
      if (getComputedStyle(node).overflow !== "visible") clip = intersect(clip, node.getBoundingClientRect());
      clips.set(node, clip);
    }
    return clip;
  };
  const outerClip = (node: Element) => getComputedStyle(node).position === "fixed" ? screen : clipOf(node.parentElement);
  const overlays = openOverlays().map((node) => ({ node, box: node.getBoundingClientRect() }));

  return [...document.querySelectorAll(ELEMENT)].flatMap((node) => {
    if (!visible(node)) return [];
    const { x, y, width, height } = intersect(node.getBoundingClientRect(), outerClip(node));
    // 只给读屏用的文字是 1×1。
    if (width <= 0 || height <= 0 || (width <= 1 && height <= 1)) return [];
    const center = centerOf({ x, y, width, height });
    // 后出现的弹层盖在上面。互相包含的不算盖住。
    if (overlays.some((overlay) => holds(overlay.box, center) && node.compareDocumentPosition(overlay.node) === Node.DOCUMENT_POSITION_FOLLOWING)) return [];
    return [{ x, y, width, height, sources: sourcesOf(node), tag: node.localName, text: textOf(node) }];
  });
}

/** 小于这个宽或高的是点或短线，不是圈。 */
const THIN = 8;

/** 面积相同时取后面的，也就是里层的。 */
const smallest = (elements: SnapshotElement[]) =>
  elements.reduce<SnapshotElement | undefined>((best, item) => (best && area(best) < area(item) ? best : item), undefined);

export function matchMarks(strokes: Stroke[], elements: SnapshotElement[]): Mark[] {
  return strokes.map((stroke) => {
    const [xs, ys] = [stroke.map((point) => point.x), stroke.map((point) => point.y)];
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const box = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    const thin = Math.min(box.width, box.height) < THIN;
    const found = thin ? [] : elements
      .filter((item) => holds(box, centerOf(item)) && area(item) <= area(box) * 1.5)
      .toSorted((a, b) => area(b) - area(a)).slice(0, 12);
    const around = smallest(elements.filter((item) => thin
      ? holds(item, centerOf(box))
      : holds(item, box) && holds(item, { x: x + box.width, y: y + box.height })));
    if (around && !found.includes(around)) found.push(around);
    return { ...box, elements: found.map(({ sources, tag, text }) => ({ sources, tag, text })) };
  });
}
