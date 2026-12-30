import { expect, test } from "vitest";
import { avatarColor, initials, OCTAGON } from "./project-avatar";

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

test("正八边形上下为水平边，八条边等长且贴满头像宽高", () => {
  expect(OCTAGON).toHaveLength(8);
  const side = 100 * Math.tan(Math.PI / 8);
  OCTAGON.forEach(([x, y], index) => {
    const [nextX, nextY] = OCTAGON[(index + 1) % OCTAGON.length]!;
    expect(Math.hypot(x - nextX, y - nextY)).toBeCloseTo(side, 8);
    expect(Math.max(Math.abs(x - 50), Math.abs(y - 50))).toBe(50);
  });
  expect(OCTAGON[0][1]).toBe(0);
  expect(OCTAGON[1][1]).toBe(0);
});
