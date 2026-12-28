import { expect, test } from "vitest";
import { avatarColor, initials } from "./project-avatar";

test("字母取最后一段的前两个，中文取第一个字", () => {
  expect(["tenon-desktop", "tenon", "my_app.v2", "X", "桌面端", "Tenon 桌面端"].map(initials)).toEqual(["De", "Te", "V2", "X", "桌", "桌"]);
});

test("颜色按文件夹名分配", () => {
  // 另用 Python 按界面规范算出的值，各端要一致。
  expect(["/Users/me/tenon", "/Users/me/tenon-desktop", "/Users/me/website/"].map(avatarColor)).toEqual(["olive", "pink", "slate"]);
});
