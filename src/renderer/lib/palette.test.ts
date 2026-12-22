import { expect, it } from "vitest";
import { searchTasks, type PaletteTask } from "./palette";

const task = (id: string, title: string, project: string, status: PaletteTask["status"] = "idle"): PaletteTask => ({ id, title, project, status });
const tasks = [
  task("a", "整理 README", "tenon"), task("b", "跑测试", "website", "running"), task("c", "Deploy", "tenon", "waiting"),
  ...Array.from({ length: 8 }, (_, index) => task("n" + index, "普通任务", "other")),
];
const ids = (query: string) => searchTasks(tasks, query).map((item) => item.id);

it("没有输入时先列等你处理和进行中的，最多 6 条", () => {
  expect(ids(" ")).toEqual(["c", "b", "a", "n0", "n1", "n2"]);
});

it("按标题和项目名匹配，不分大小写，多个词都要出现", () => {
  expect(ids("TENON")).toEqual(["c", "a"]);
  expect(ids("readme tenon")).toEqual(["a"]);
  expect(ids("readme website")).toEqual([]);
});
