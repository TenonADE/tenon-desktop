import type { Project, Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { foldTasks, groupTasks, type TaskNode } from "./sidebar-groups";

const project = (id: string, kind?: Project["kind"]): Project => ({ type: "Project", id, deviceId: "d", name: id, path: "/" + id, ...(kind ? { kind } : {}) });
const session = (id: string, projectId: string, extra: Partial<Session> = {}): Session =>
  ({ type: "Session", id, projectId, runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });

function outline(projects: Project[], list: Session[]) {
  const text = (node: TaskNode): string => node.id + (node.children.length ? `(${node.children.map(text).join(" ")})` : "");
  return groupTasks(projects, list.map((item) => item.id), Object.fromEntries(list.map((item) => [item.id, item])))
    .map((group) => `${group.kind}:${group.name ?? ""}:${group.tasks.map(text).join(" ")}`);
}

describe("groupTasks", () => {
  it("总管在前、无项目在后，空项目保留，未知项目归到其他", () => {
    expect(outline([project("tmp", "scratch"), project("a"), project("b")], [
      session("s", "tmp"), session("x", "gone"), session("a1", "a"), session("boss", "a", { plugins: [{ pluginId: "super-agent" }] }),
    ])).toEqual(["agents::boss", "project:a:a1", "project:b:", "other::x", "scratch::s"]);
  });

  it("子任务归到列表里的父任务下，可以多层，也可以跨项目", () => {
    expect(outline([project("a"), project("b")], [
      session("sub", "b", { kind: "subagent", parentSessionId: "worker" }),
      session("worker", "b", { delegatedFrom: { sessionId: "root", delegationId: "d1" } }),
      session("root", "a"),
    ])).toEqual(["project:a:root(worker(sub))", "project:b:"]);
  });

  it("父任务不在列表里，或在另一台电脑上时，按普通任务显示", () => {
    expect(outline([project("a")], [
      session("lost", "a", { parentSessionId: "gone" }),
      session("remote", "a", { delegatedFrom: { sessionId: "root", delegationId: "d1", peerId: "p" } }),
      session("root", "a"),
    ])).toEqual(["project:a:lost remote root"]);
  });
});

describe("foldTasks", () => {
  const tasks = (count: number): TaskNode[] => Array.from({ length: count }, (_, index) => ({ id: "t" + index, children: [] }));
  const ids = (result: { visible: TaskNode[] }) => result.visible.map((task) => task.id).join(" ");

  it("至少能藏 2 条才收起", () => {
    expect(foldTasks(tasks(6), new Set()).hidden).toBe(0);
    expect(foldTasks(tasks(6), new Set()).visible).toHaveLength(6);
    expect(foldTasks(tasks(7), new Set())).toMatchObject({ hidden: 2 });
    expect(foldTasks(tasks(7), new Set(["t6"])).hidden).toBe(0);
  });

  it("要保留的任务和它的父任务始终显示，位置不变", () => {
    const list = tasks(9);
    list[7]!.children = [{ id: "child", children: [] }];
    const result = foldTasks(list, new Set(["child", "t0"]));
    expect(ids(result)).toBe("t0 t1 t2 t3 t4 t7");
    expect(result.hidden).toBe(3);
  });
});
