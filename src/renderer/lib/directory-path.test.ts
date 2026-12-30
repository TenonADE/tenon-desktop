import { expect, it } from "vitest";
import { directoryInputError, expandHome, pathCrumbs } from "./directory-path";

it("面包屑按目标电脑的路径切分，支持根目录、Windows 盘符和共享", () => {
  expect(pathCrumbs("/").map(x => x.path)).toEqual(["/"]);
  expect(pathCrumbs("/Users/我的 App").map(x => x.path)).toEqual(["/", "/Users", "/Users/我的 App"]);
  expect(pathCrumbs("D:\\Work\\app").map(x => x.path)).toEqual(["D:\\", "D:\\Work", "D:\\Work\\app"]);
  expect(pathCrumbs("\\\\lab\\shared\\app").map(x => x.path)).toEqual(["\\\\lab\\shared\\", "\\\\lab\\shared\\app"]);
});

it("只展开目标机的主目录", () => {
  expect(expandHome("~/work", "/Users/demo")).toBe("/Users/demo/work");
  expect(expandHome("~", "C:\\Users\\demo")).toBe("C:\\Users\\demo");
  expect(expandHome("~other/secret", "/Users/demo")).toBe("~other/secret");
});

it("拦截会使连接断开的空路径和超长文件夹名，键盘和按钮遵守同一限制", () => {
  expect(directoryInputError("path", "  ")).toBe("directory.emptyPath");
  expect(directoryInputError("path", "~/work")).toBeUndefined();
  for (const name of ["", ".", "..", "../app", "a\\b", "a".repeat(256)]) {
    expect(directoryInputError("folder", name)).toBe("directory.badName");
  }
  expect(directoryInputError("folder", "a".repeat(254) + "🌲")).toBeUndefined();
});
