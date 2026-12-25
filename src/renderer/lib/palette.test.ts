import { expect, it } from "vitest";
import { pageGroups, searchProjects, searchTasks, type PaletteTask } from "./palette";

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

it("项目按名称和路径找，名称相符的在前，没有输入时不列", () => {
  const project = (title: string, path: string) => ({ id: title, title, path, projectId: title, hostId: "local" });
  const projects = [project("docs", "~/website/docs"), project("website", "~/website"), project("tenon", "~/tenon")];
  expect(searchProjects(projects, "WEB").map(({ id }) => id)).toEqual(["website", "docs"]);
  expect(searchProjects(projects, " ")).toEqual([]);
});

it("一组放不下时末尾写还能显示几个，点过后每次多列 20 个；空的组不列", () => {
  const items = Array.from({ length: 31 }, (_, index) => ({ id: "s" + index }));
  const groups = [{ id: "projects", label: "项目", items: [], limit: 6 }, { id: "archived", label: "已归档", items, limit: 6 }];
  const page = (times: number) => pageGroups(groups, { archived: times }).map(({ id, items: rows }) => [id, rows.length, rows.at(-1)]);
  expect(page(0)).toEqual([["archived", 7, expect.objectContaining({ more: "archived", count: 20 })]]);
  expect(page(1)).toEqual([["archived", 27, expect.objectContaining({ more: "archived", count: 5 })]]);
  expect(page(2)).toEqual([["archived", 31, { id: "s30" }]]);
});
