import type { PluginInfo, Project, Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { agentsIn, byRecent, foldTasks, folderOf, groupTasks, needsYou, taskTree, withinTask, type TaskNode } from "./sidebar-groups";

const project = (id: string, kind?: Project["kind"]): Project => ({ type: "Project", id, deviceId: "d", name: id, path: "/" + id, ...(kind ? { kind } : {}) });
const session = (id: string, projectId: string, extra: Partial<Session> = {}): Session =>
  ({ type: "Session", id, projectId, runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });

const plugin = (id: string, coordinator = false, enabled = true): PluginInfo => ({
  type: "PluginInfo", enabled, peer: false, status: enabled ? "running" : "disabled",
  manifest: { id, name: id, version: "1.0.0", api: 1, entry: "dist/main.mjs", contributes: { coordinator } },
});

function outline(projects: Project[], list: Session[], plugins: PluginInfo[] = [plugin("super-agent", true)]) {
  const text = (node: TaskNode): string => node.id + (node.children.length ? `(${node.children.map(text).join(" ")})` : "");
  return groupTasks(projects, list.map((item) => item.id), Object.fromEntries(list.map((item) => [item.id, item])), plugins)
    .map((group) => `${group.kind}:${group.name ?? ""}:${group.tasks.map(text).join(" ")}`);
}

describe("groupTasks", () => {
  it("不含总管，无项目在后，空项目保留，未知项目归到其他", () => {
    expect(outline([project("tmp", "scratch"), project("a"), project("b")], [
      session("s", "tmp"), session("x", "gone"), session("a1", "a"), session("boss", "a", { plugins: [{ pluginId: "super-agent" }] }),
    ])).toEqual(["project:a:a1", "project:b:", "other::x", "scratch::s"]);
  });

  it("子任务归到列表里的父任务下，可以多层，也可以跨项目", () => {
    expect(outline([project("a"), project("b")], [
      session("sub", "b", { kind: "subagent", parentSessionId: "worker" }),
      session("worker", "b", { delegatedFrom: { sessionId: "root", delegationId: "d1" } }),
      session("root", "a"),
    ])).toEqual(["project:a:root(worker(sub))", "project:b:"]);
  });

  it("话题不算任务，按总管归组；总管解绑后，原来的总管和话题都不出现在任务列表里", () => {
    const list = [
      session("topic", "tmp", { topicOf: "boss", pinned: true }),
      session("helper", "tmp", { kind: "subagent", parentSessionId: "topic" }),
      session("boss", "tmp", { plugins: [{ pluginId: "super-agent" }] }),
      session("a1", "a"),
    ];
    expect(outline([project("tmp", "scratch"), project("a")], list)).toEqual(["project:a:a1"]);
    expect(outline([project("tmp", "scratch"), project("a")], list, [])).toEqual(["project:a:a1"]);
    const sessions = Object.fromEntries(list.map((item) => [item.id, item]));
    expect(agentsIn(["topic", "a1"], sessions, () => false)).toEqual(new Set(["boss"]));
    expect(withinTask((id) => sessions[id], "helper", "boss")).toBe(true);
  });

  it("按协调角色识别总管，插件名不是 super-agent 也算；已停用但已安装的仍算；查不到的插件不算", () => {
    const boss = plugin("boss", true, false);
    const other = plugin("other", true);
    const list = [
      session("a", "a", { plugins: [{ pluginId: "boss" }] }),
      session("b", "a", { plugins: [{ pluginId: "other" }] }),
      session("c", "a", { plugins: [{ pluginId: "gone" }] }),
    ];
    expect(outline([project("a")], list, [boss, other])).toEqual(["project:a:c"]);
    expect(outline([project("a")], list, [])).toEqual(["project:a:a b c"]);
  });

  it("父任务不在列表里时按普通任务显示，例如父任务在另一台电脑上", () => {
    expect(outline([project("a")], [
      session("lost", "a", { parentSessionId: "gone" }),
      session("remote", "a", { delegatedFrom: { sessionId: "far", delegationId: "d1", peerId: "p" } }),
      session("root", "a"),
    ])).toEqual(["project:a:lost remote root"]);
  });

  it("总管派出的任务归到实际项目，原生子助手和它再派出的仍挂在父任务下", () => {
    const list = [
      session("boss", "a", { plugins: [{ pluginId: "super-agent" }] }),
      session("helper", "a", { kind: "subagent", parentSessionId: "boss" }),
      session("worker", "b", { delegatedFrom: { sessionId: "boss", delegationId: "d1" } }),
      session("deep", "b", { delegatedFrom: { sessionId: "worker", delegationId: "d2" } }),
    ];
    expect(outline([project("a"), project("b")], list)).toEqual(["project:a:", "project:b:worker(deep)"]);
    const tree = taskTree(list.map(({ id }) => id), Object.fromEntries(list.map((item) => [item.id, item])), new Set(["boss"]));
    expect(tree.map(({ id, children }) => [id, children.map((child) => child.id)])).toEqual([["boss", ["helper"]], ["worker", ["deep"]]]);
  });

  it("同一仓库的工作树合并到主工作树的文件夹，没登记主工作树时用第一个", () => {
    const tree = (id: string, repo: string, worktree: boolean): Project =>
      ({ ...project(id), repository: { id: repo, root: "/" + id, worktree } });
    const projects = [tree("a-ui", "repo", true), project("plain"), tree("a", "repo", false), tree("b-1", "other", true), tree("b-2", "other", true)];
    expect(outline(projects, [session("ui", "a-ui"), session("main", "a"), session("b", "b-2"), session("p", "plain")]))
      .toEqual(["project:plain:p", "project:a:ui main", "project:b-1:b"]);
    expect(folderOf(projects, projects[0]!).name).toBe("a");
  });
});

describe("置顶和下级", () => {
  it("置顶的顶层任务单独成组、不在原分组重复；置顶的子任务留在父任务下", () => {
    const list = [
      session("a1", "a", { pinned: true }),
      session("kid", "a", { parentSessionId: "a1", pinned: true }),
      session("b1", "b"),
      session("boss", "a", { pinned: true, plugins: [{ pluginId: "super-agent" }] }),
    ];
    expect(outline([project("a"), project("b")], list)).toEqual(["pinned::a1(kid)", "project:a:", "project:b:b1"]);
    expect(outline([project("a")], [session("x", "a", { pinned: false })])).toEqual(["project:a:x"]);
  });

  it("withinTask 沿父任务向上找，跨电脑的发起任务不算", () => {
    const sessions = new Map([
      session("root", "a"), session("worker", "a", { delegatedFrom: { sessionId: "root", delegationId: "d" } }),
      session("sub", "a", { parentSessionId: "worker" }), session("far", "a", { delegatedFrom: { sessionId: "root", delegationId: "e", peerId: "p" } }),
    ].map((item) => [item.id, item]));
    const within = (id: string) => withinTask((key) => sessions.get(key), id, "root");
    expect(["root", "worker", "sub", "far"].map(within)).toEqual([true, true, true, false]);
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

const treeOf = (list: Session[]) => taskTree(list.map((item) => item.id), Object.fromEntries(list.map((item) => [item.id, item])));
const remoteChild = (id: string, sessionId: string) => session(id, "a", { delegatedFrom: { sessionId, delegationId: id, peerId: "p" } });

describe("byRecent", () => {
  const text = (nodes: TaskNode[]): string => nodes.map((node) => node.id + (node.children.length ? `(${text(node.children)})` : "")).join(" ");
  const recent = (list: Session[], times: Record<string, number>) => text(byRecent(treeOf(list), (id) => times[id] ?? 0));

  it("最近活动的在前，跨电脑的子任务接在父任务下，它的活动也算父任务的", () => {
    expect(recent([session("old", "a"), session("new", "a"), session("root", "a"), remoteChild("k1", "root"), remoteChild("k2", "root")],
      { old: 1, new: 5, root: 2, k1: 3, k2: 9 })).toBe("root(k2 k1) new old");
  });

  it("父任务不在列表里时按普通任务排列；没有时间的在最后，保持原顺序", () => {
    expect(recent([session("x", "a"), session("y", "a"), remoteChild("lost", "gone")], { lost: 4 })).toBe("lost x y");
  });
});

describe("needsYou", () => {
  function rows(list: [Session, ("waiting" | "error")?][], agents: string[] = [], count = 4, covered: string[] = []) {
    const status = new Map(list.map(([item, value]) => [item.id, value]));
    return needsYou(treeOf(list.map(([item]) => item)), (id) => status.get(id), (id) => agents.includes(id) ? { count, sessions: new Set(covered) } : undefined)
      .map((row) => row.id + (row.count ? `[${row.count}]` : ""));
  }

  it("等你的在前，出错的在后，子任务也列出", () => {
    expect(rows([
      [session("bad", "a"), "error"], [session("run", "a")],
      [session("root", "a")], [session("kid", "a", { parentSessionId: "root" }), "waiting"], [session("ask", "a"), "waiting"],
    ])).toEqual(["kid", "ask", "bad"]);
    expect(rows([[session("run", "a")]])).toEqual([]);
  });

  it("总管和它派出的合成一行，跨电脑和隔一层的也算", () => {
    expect(rows([
      [session("boss", "a"), "waiting"], [session("w1", "a", { parentSessionId: "boss" })],
      [session("deep", "a", { parentSessionId: "w1" }), "error"], [remoteChild("far", "boss"), "waiting"],
      [session("other", "a"), "error"],
    ], ["boss"], 4, ["boss", "far"])).toEqual(["boss[4]", "other"]);
  });

  it("面板没列出的审批单独列出，不会漏掉", () => {
    expect(rows([
      [session("boss", "a")], [remoteChild("far", "boss"), "waiting"], [session("w1", "a", { parentSessionId: "boss" }), "waiting"],
    ], ["boss"], 1, ["w1"])).toEqual(["boss[1]", "far"]);
  });

  it("总管自己出错单独列出，派出的出错由总管处理", () => {
    const list: [Session, "error"][] = [[session("boss", "a"), "error"], [session("w1", "a", { parentSessionId: "boss" }), "error"]];
    expect(rows(list, ["boss"], 0)).toEqual(["boss"]);
    expect(rows(list, ["boss"], 2)).toEqual(["boss[2]", "boss"]);
  });
});
