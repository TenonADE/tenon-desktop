import { expect, test } from "vitest";
import { avatarColor, HEXAGON, initials } from "./project-avatar";

test("字母取最后一段的前两个，中文取第一个字", () => {
  expect(["tenon-desktop", "tenon", "my_app.v2", "X", "桌面端", "Tenon 桌面端"].map(initials)).toEqual(["De", "Te", "V2", "X", "桌", "桌"]);
});

test("颜色按文件夹名分配", () => {
  // 另用 Python 按界面规范算出的值，各端要一致。
  expect(["/Users/me/tenon", "/Users/me/tenon-desktop", "/Users/me/website/"].map(avatarColor)).toEqual(["olive", "pink", "slate"]);
});

test("组合字符和增补平面的汉字取完整的字", () => {
  expect(initials("项目-𠮷野")).toBe("𠮷");
  expect(initials("项目-👨‍👩‍👧")).toBe("👨‍👩‍👧");
  expect(initials("--")).toBe("--");
});

test("正六边形的六个顶点距中心和相邻顶点都是半个头像边长", () => {
  HEXAGON.forEach(([x, y], index) => {
    const [nextX, nextY] = HEXAGON[(index + 1) % 6]!;
    expect(Math.hypot(x - 50, y - 50)).toBeCloseTo(50);
    expect(Math.hypot(x - nextX, y - nextY)).toBeCloseTo(50);
  });
});
