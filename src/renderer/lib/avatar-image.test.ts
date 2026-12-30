import { expect, it } from "vitest";
import { centerOf, fitView, imageUrl, projectCrop, sideOf } from "./avatar-image";

const wide = { width: 400, height: 200 };

it("默认取中间，短边占满", () => {
  expect(centerOf(wide)).toEqual({ zoom: 1, x: 200, y: 100 });
  expect(sideOf(wide, centerOf(wide))).toBe(200);
});

it("移动和缩放不超出图片", () => {
  expect(fitView(wide, { zoom: 1, x: -50, y: 500 })).toEqual({ zoom: 1, x: 100, y: 100 });
  expect(fitView(wide, { zoom: 2, x: 1000, y: 0 })).toEqual({ zoom: 2, x: 350, y: 50 });
  expect(fitView(wide, { zoom: 0.1, x: 200, y: 100 }).zoom).toBe(1);
  expect(fitView(wide, { zoom: 99, x: 200, y: 100 }).zoom).toBe(4);
});

it("data URL 的格式按文件头判断", () => {
  expect(imageUrl("iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(imageUrl("/9j/4AAQ")).toMatch(/^data:image\/jpeg;/);
  expect(imageUrl(btoa("RIFF\0\0\0\0WEBPVP8 "))).toMatch(/^data:image\/webp;/);
});

it("透明标志按长边留白，缩小或移动不会丢掉整张图，重开已保存图片不再次缩小", () => {
  expect(projectCrop(wide, false)).toEqual(centerOf(wide));
  const view = projectCrop(wide, true);
  expect(wide.width / sideOf(wide, view)).toBeCloseTo(0.74);
  const edge = fitView(wide, { ...view, x: -10000, y: 10000, zoom: 0.01 });
  expect(edge).toEqual({ minZoom: 0.25, zoom: 0.25, x: 0, y: 400 });
  expect(projectCrop({ width: 96, height: 96 }, true, true).zoom).toBe(1);
});
