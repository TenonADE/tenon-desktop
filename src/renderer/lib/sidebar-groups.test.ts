import type { PluginInfo, Project, Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import type { RowStatus } from "./row-status";
import { foldTasks, groupByStatus, groupTasks, taskKind, taskTree, withinTask, type TaskNode } from "./sidebar-groups";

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

  it("按协调角色识别总管，插件名不是 super-agent 也算；已停用但已安装的旧任务仍算；查不到的插件不算", () => {
    const boss = plugin("boss", true, false);
    const other = plugin("other", true);
    const list = [
      session("a", "a", { plugins: [{ pluginId: "boss" }] }),
      session("b", "a", { plugins: [{ pluginId: "other" }] }),
      session("c", "a", { plugins: [{ pluginId: "gone" }] }),
    ];
    expect(outline([project("a")], list, [boss, other])).toEqual(["agents::a b", "project:a:c"]);
    expect(taskKind(list[0], project("a"), [boss])).toBe("agents");
    expect(taskKind(list[1], project("a"), [boss, other])).toBe("agents");
    expect(taskKind(list[2], project("a"), [boss, other])).toBe("project");
    expect(taskKind(list[0], project("a"), [])).toBe("project");
  });

  it("父任务不在列表里，或在另一台电脑上时，按普通任务显示", () => {
    expect(outline([project("a")], [
      session("lost", "a", { parentSessionId: "gone" }),
      session("remote", "a", { delegatedFrom: { sessionId: "root", delegationId: "d1", peerId: "p" } }),
      session("root", "a"),
    ])).toEqual(["project:a:lost remote root"]);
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
    expect(outline([project("a"), project("b")], list)).toEqual(["pinned::a1(kid) boss", "project:a:", "project:b:b1"]);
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

describe("groupByStatus", () => {
  /** 每组写成“组: 卡片…”，因子孙进组的卡片写成“卡片<子孙”。 */
  function cards(list: [Session, RowStatus][]) {
    const status = new Map(list.map(([item, value]) => [item.id, value]));
    const tree = taskTree(list.map(([item]) => item.id), Object.fromEntries(list.map(([item]) => [item.id, item])));
    return groupByStatus(tree, (id) => status.get(id)!)
      .map((group) => `${group.key}: ${group.cards.map((card) => card.id + (card.lead === card.id ? "" : "<" + card.lead)).join(" ")}`);
  }
  const child = (id: string, parentSessionId: string) => session(id, "a", { kind: "subagent", parentSessionId });

  it("按状态分四组，等你处理的排在出错的前面，其余保持原顺序", () => {
    expect(cards([
      [session("idle", "a"), "idle"], [session("run", "a"), "running"], [session("bad", "a"), "error"], [session("new", "a"), "unread"],
      [session("ask", "a"), "waiting"], [session("boot", "a"), "starting"], [session("stop", "a"), "interrupted"], [session("back", "a"), "background"],
    ])).toEqual(["needsYou: ask bad", "newReplies: new", "inProgress: run boot back", "finished: idle stop"]);
  });

  it("空的组不返回，没有任务时什么都没有", () => {
    expect(cards([[session("run", "a"), "running"]])).toEqual(["inProgress: run"]);
    expect(cards([])).toEqual([]);
  });

  it("父任务随最靠前的子孙进组，多层也算，并指出是哪一个", () => {
    expect(cards([
      [session("root", "a"), "idle"], [child("mid", "root"), "running"], [child("leaf", "mid"), "waiting"],
      [session("other", "a"), "background"], [child("new", "other"), "unread"],
    ])).toEqual(["needsYou: root<leaf", "newReplies: other<new"]);
  });

  it("自己已经一样靠前时不归因于子任务，出错的任务仍指出在等你的子任务", () => {
    expect(cards([
      [session("same", "a"), "background"], [child("run", "same"), "running"],
      [session("bad", "a"), "error"], [child("ask", "bad"), "waiting"],
      [session("ask2", "a"), "waiting"], [child("bad2", "ask2"), "error"],
    ])).toEqual(["needsYou: bad<ask ask2", "inProgress: same"]);
  });

  it("父任务在另一台电脑上或不在列表里时，子任务自己占一张卡片", () => {
    expect(cards([
      [session("root", "a"), "idle"], [child("lost", "gone"), "waiting"],
      [session("remote", "a", { delegatedFrom: { sessionId: "root", delegationId: "d1", peerId: "p" } }), "error"],
    ])).toEqual(["needsYou: lost remote", "finished: root"]);
  });

  it("members 包含自己和所有子孙", () => {
    const list = [session("root", "a"), child("mid", "root"), child("leaf", "mid")];
    const tree = taskTree(list.map((item) => item.id), Object.fromEntries(list.map((item) => [item.id, item])));
    expect(groupByStatus(tree, () => "idle")[0]!.cards[0]!.members).toEqual(["root", "mid", "leaf"]);
  });
});
