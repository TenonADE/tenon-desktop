import { expect, it } from "vitest";
import type { MessageMatch } from "@tenonade/protocol";
import { addMatches, hitParts, hostsLeft, messageRows, newSearch, pageGroups, searchProjects, searchTasks, type PaletteTask } from "./palette";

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

const match = (sessionId: string, itemId: string): MessageMatch => ({ sessionId, itemId, role: "user", startedAt: 0, snippet: "词", matchStart: 0, matchEnd: 1 });
const result = (matches: MessageMatch[], hasMore = false, moreSessionIds?: string[]) => ({ type: "MessageMatches" as const, matches, hasMore, ...(moreSessionIds && { moreSessionIds }) });

it("消息内容先到先列，后到的和更早的接在后面，重复的不再列", () => {
  const first = addMatches(newSearch, "b", 2, result([match("s2", "1"), match("s2", "2")], true));
  const both = addMatches(first, "a", 2, result([match("s1", "1")]));
  const more = addMatches({ ...both, limit: 4 }, "b", 4, result([match("s2", "1"), match("s2", "2"), match("s2", "3")]));
  expect(more.rows.map(({ id }) => id)).toEqual(["s2/1", "s2/2", "s1/1", "s2/3"]);
  expect(more.rows[0]).toBe(first.rows[0]);
});

it("只向没搜过的、还有更早结果的电脑再要；出错的记下来，搜到后去掉", () => {
  const search = addMatches(addMatches(newSearch, "full", 20, result(Array.from({ length: 20 }, (_, i) => match("s", String(i))), true)), "done", 20, result([match("t", "1")], true, ["t"]));
  expect(hostsLeft(search, ["full", "done", "new"])).toEqual(["new"]);
  expect(hostsLeft({ ...search, limit: 40 }, ["full", "done", "new"])).toEqual(["full", "new"]);
  const failed = addMatches(search, "new", 20);
  expect([failed.failed, hostsLeft(failed, ["new"])]).toEqual([["new"], ["new"]]);
  expect(addMatches(failed, "new", 20, result([])).failed).toEqual([]);
});

it("“在这个对话里继续找”只跟在还有更多命中的对话最后一条后面", () => {
  const search = addMatches(newSearch, "a", 20, result([match("s1", "1"), match("s2", "1"), match("s1", "2"), match("s3", "1")], true, ["s1"]));
  expect(messageRows(search).map(({ id }) => id)).toEqual(["s1/1", "s2/1", "s1/2", "inside/s1", "s3/1"]);
});

it("命中的词前面太长时截短，不切开表情", () => {
  expect(hitParts({ snippet: "前文命中后文", matchStart: 2, matchEnd: 4 })).toEqual(["前文", "命中", "后文"]);
  expect(hitParts({ snippet: "😀".repeat(24) + "命中", matchStart: 48, matchEnd: 50 })).toEqual(["…" + "😀".repeat(20), "命中", ""]);
});
