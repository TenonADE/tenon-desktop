import { expect, it } from "vitest";
import { arrangePages, fitPages, visiblePages, zoomAt } from "./canvas-view";

const page = { path: "home.html", title: "首页" };
const pages = arrangePages({ version: 1, pages: [
  page, { ...page, path: "phone.htm", width: 390, height: 844 },
  { ...page, path: "a.html", width: 640 }, { ...page, path: "b.html" }, { ...page, path: "c.html" },
] });

it("每行向上取整，按同行最高页换行，使用默认尺寸", () => {
  expect(pages.map(p => [p.x, p.y, p.width, p.height])).toEqual([
    [0, 0, 1280, 800], [1360, 0, 390, 844], [1830, 0, 640, 800], [0, 924, 1280, 800], [1360, 924, 1280, 800],
  ]);
});

it("保留负坐标，按较窄的一边居中看全，留出标题和工具条", () => {
  const placed = arrangePages({ version: 1, pages: [{ ...page, x: -1280, y: -400 }, { ...page, path: "next.html", x: 0, y: -400 }] });
  expect(fitPages(placed, { width: 1328, height: 800 })).toEqual({ scale: 0.5, x: 664, y: 392 });
  expect(fitPages(placed, { width: 1328, height: 304 }).scale).toBe(0.25);
  expect(fitPages(placed, { width: 8192, height: 4096 }).scale).toBe(2);
  expect(fitPages(placed, { width: 240, height: 304 }).scale).toBe(0.075);
});

it("缩放到上下限仍保持指针下的画布坐标", () => {
  const view = { x: -200, y: 50, scale: 0.5 };
  const point = { x: 120, y: 200 };
  expect(zoomAt(view, point, 3)).toEqual({ x: -1160, y: -400, scale: 2 });
  expect(zoomAt(view, point, 0.01)).toEqual({ x: 56, y: 170, scale: 0.1 });
});

it("平移缩放后只选相交的页面，接触边界不算", () => {
  expect(visiblePages(pages, { x: -100, y: -100, scale: 1 }, { width: 0, height: 0 })).toEqual([]);
  const size = { width: 680, height: 462 };
  expect(visiblePages(pages, { x: 0, y: 0, scale: 0.5 }, size)).toEqual([pages[0]]);
  expect(visiblePages(pages, { x: -640, y: -400, scale: 0.5 }, size)).toEqual([pages[4], pages[1]]);
});

it("按中心距离选最近的六张，同距优先清单靠前的页面", () => {
  const row = Array.from({ length: 9 }, (_, i) => ({ ...pages[0]!, path: i + ".html", x: i * 200, width: 200 }));
  const selected = visiblePages(row, { x: 0, y: 0, scale: 1 }, { width: 1800, height: 800 });
  expect(selected.map(p => p.path)).toEqual([4, 3, 5, 2, 6, 1].map(i => i + ".html"));
});
