import { expect, it } from "vitest";
import { centerOf, fitView, imageUrl, sideOf } from "./avatar-image";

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
