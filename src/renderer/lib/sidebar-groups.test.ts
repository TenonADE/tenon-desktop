import type { Project, Session, SessionPin } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import {
  agentsIn, byActivity, byRecent, chatGroups, foldTasks, folderOf, groupTasks, needsEach, needsYou, OTHER, recentSince, SCRATCH, sortTasks, taskTree, withinTask,
  type Board, type TaskBlocks, type TaskFolder, type TaskNode,
} from "./sidebar-groups";

const project = (id: string, kind?: Project["kind"]): Project => ({ type: "Project", id, deviceId: "d", name: id, path: "/" + id, ...(kind ? { kind } : {}) });
const session = (id: string, projectId: string, extra: Partial<Session> = {}): Session =>
  ({ type: "Session", id, projectId, runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });

const recordOf = (list: Session[]) => Object.fromEntries(list.map((item) => [item.id, item]));
const text = (nodes: TaskNode[]): string => nodes.map((node) => node.id + (node.children.length ? `(${text(node.children)})` : "")).join(" ");
const boss = (id: string, projectId: string, extra: Partial<Session> = {}) => session(id, projectId, { plugins: [{ pluginId: "super-agent" }], ...extra });
const from = (sessionId: string): Partial<Session> => ({ delegatedFrom: { sessionId, delegationId: "d-" + sessionId } });
const pin = (scope: SessionPin["scope"], at = 1): Partial<Session> => ({ pin: { scope, at }, pinned: scope === "global" });

/** 归类。带 super-agent 的是总管，项目 ID 相同算同一个文件夹，times 是最近活动时间。 */
function sort(list: Session[], { snoozed = [], needs = [], times = {} }: { snoozed?: string[]; needs?: string[]; times?: Record<string, number> } = {}) {
  const sessions = recordOf(list);
  const order = list.map(({ id }) => id);
  return sortTasks(order, sessions, {
    agents: agentsIn(order, sessions, (id) => !!sessions[id]?.plugins?.length),
    folders: Object.fromEntries(list.map(({ id, projectId }) => [id, projectId])),
    snoozed: new Set(snoozed), needs: new Set(needs), activeAt: (id) => times[id] ?? 0,
  });
}

/** 一台电脑上的显示顺序，每行一处。 */
function outline(projects: Project[], list: Session[], options?: Parameters<typeof sort>[1]) {
  const sorted = sort(list, options);
  const host = groupTasks(projects, sorted.tasks, recordOf(list), [...sorted.later, ...sorted.pinned]);
  const line = ({ key, pins, groups, tasks }: TaskFolder) => [
    `${key === SCRATCH ? "scratch" : key === OTHER ? "other" : key}:`,
    ...(pins.length ? [`置顶[${text(pins)}]`] : []), ...groups.map((group) => `${group.id}[${text(group.tasks)}]`), ...(tasks.length ? [text(tasks)] : []),
  ].join(" ");
  return [
    ...(host.pins.length ? [`置顶[${text(host.pins)}]`] : []),
    ...host.groups.map(({ group, folders }) => `${group.name}{${folders.map(line).join("; ")}}`),
    ...host.folders.map(line),
  ];
}

describe("sortTasks", () => {
  it("总管、话题、稍后提醒、全局置顶和其余各归一处，不重复", () => {
    const result = sort([
      boss("boss", "a", pin("global")), session("topic", "a", { topicOf: "boss", ...pin("global") }),
      session("later", "a", { snoozedUntil: 9, ...pin("global") }), session("top", "a", pin("global")), session("dev", "a", pin("device")), session("rest", "a"),
    ], { snoozed: ["later"] });
    expect({ ...result, agents: text(result.agents), topics: text(result.topics.boss!), later: text(result.later), pinned: text(result.pinned), tasks: text(result.tasks) })
      .toEqual({ agents: "boss", topics: "topic", later: "later", pinned: "top", tasks: "dev rest" });
  });

  it("需要用户处理的不进稍后提醒，子任务需要处理时也不进；子任务自己的提醒不影响位置", () => {
    const list = [
      session("ask", "a", { snoozedUntil: 5 }), session("root", "a", { snoozedUntil: 5 }), session("kid", "a", { parentSessionId: "root" }),
      session("quiet", "a", { snoozedUntil: 5 }), session("top", "a"), session("sub", "a", { parentSessionId: "top", snoozedUntil: 5 }),
    ];
    const snoozed = ["ask", "root", "quiet", "sub"];
    expect(text(sort(list, { snoozed, needs: ["ask", "kid"] }).later)).toBe("quiet");
    expect(text(sort(list, { snoozed, needs: ["ask", "kid"] }).tasks)).toBe("ask root(kid) top(sub)");
    expect(text(sort(list, { snoozed }).later)).toBe("ask root(kid) quiet");
  });

  it("提醒早的在前，后置顶的在前、时间未知的在最后，其余最近活动的在前", () => {
    const result = sort([
      session("l1", "a", { snoozedUntil: 9 }), session("l2", "a", { snoozedUntil: 3 }),
      session("old", "a", { pinned: true }), session("p1", "a", pin("global", 1)), session("p2", "a", pin("global", 2)),
      session("t1", "a"), session("t2", "a"),
    ], { snoozed: ["l1", "l2"], times: { t1: 1, t2: 2 } });
    expect([result.later, result.pinned, result.tasks].map(text)).toEqual(["l2 l1", "p2 p1 old", "t2 t1"]);
  });

  it("同一项目里派出的留在父任务下；总管派出的和派到其他项目的单独列出，原生子助手始终跟着父任务", () => {
    expect(outline([project("a"), project("b")], [
      boss("boss", "a"), session("helper", "a", { kind: "subagent", parentSessionId: "boss" }),
      session("worker", "a", from("boss")), session("deep", "a", from("worker")), session("away", "b", from("worker")),
      session("sub", "b", { kind: "subagent", parentSessionId: "away" }),
    ])).toEqual(["a: worker(deep)", "b: away(sub)"]);
  });

  it("父任务不在列表里时按普通任务显示，例如父任务在另一台电脑上", () => {
    expect(outline([project("a")], [session("lost", "a", { parentSessionId: "gone" }), remoteChild("far", "elsewhere"), session("root", "a")]))
      .toEqual(["a: lost far root"]);
  });

  it("总管解绑后，仍按它的话题认出来", () => {
    const list = [session("topic", "a", { topicOf: "boss" }), session("helper", "a", { kind: "subagent", parentSessionId: "topic" }), session("boss", "a")];
    expect(agentsIn(["topic"], recordOf(list), () => false)).toEqual(new Set(["boss"]));
    expect(sort(list)).toMatchObject({ tasks: [], agents: [{ id: "boss" }] });
    expect(withinTask((id) => recordOf(list)[id], "helper", "boss")).toBe(true);
  });
});

describe("groupTasks", () => {
  const chat = (id: string, name = id): Partial<Session> => ({ group: { id, name, updatedAt: 1 } });

  it("无项目在后，空项目保留，未知项目归到其他", () => {
    expect(outline([project("tmp", "scratch"), project("a"), project("b")], [session("s", "tmp"), session("x", "gone"), session("a1", "a")]))
      .toEqual(["a: a1", "b:", "other: x", "scratch: s"]);
  });

  it("机器置顶在电脑下单列，项目里依次是项目置顶、对话分组和其他对话", () => {
    expect(outline([project("a"), project("b")], [
      session("rest", "a"), session("g1", "a", chat("G")), session("p1", "a", { ...pin("project", 1), ...chat("G") }), session("p2", "a", pin("project", 2)),
      session("g2", "a", chat("G")), session("dev", "b", { ...pin("device"), ...chat("G") }), session("g3", "b", chat("G")),
    ])).toEqual(["置顶[dev]", "a: 置顶[p2 p1] G[g1 g2] rest", "b: G[g3]"]);
  });

  it("分组按成员最近的活动排先后，只剩一个成员也保留", () => {
    expect(outline([project("a")], [session("x", "a", chat("X")), session("y", "a", chat("Y")), session("z", "a", chat("X"))], { times: { x: 1, y: 2 } }))
      .toEqual(["a: Y[y] X[x z]"]);
  });

  it("项目分组排在没分组的项目前面，组里没有对话的项目也在", () => {
    const grouped = (id: string): Project => ({ ...project(id), group: { id: "G", name: "网站" } });
    expect(outline([project("a"), grouped("b"), grouped("c")], [session("b1", "b")])).toEqual(["网站{b: b1; c:}", "a:"]);
  });

  it("有对话显示在置顶或稍后提醒里时记下来，空项目据此决定要不要提示", () => {
    const list = [session("top", "a", pin("global")), session("dev", "b", pin("device")), session("later", "c", { snoozedUntil: 5 })];
    const { tasks, pinned, later } = sort(list, { snoozed: ["later"] });
    const { folders } = groupTasks(["a", "b", "c", "d"].map((id) => project(id)), tasks, recordOf(list), [...later, ...pinned]);
    expect(folders.map(({ key, moved }) => [key, moved])).toEqual([["a", true], ["b", true], ["c", true], ["d", false]]);
  });

  it("同一仓库的工作树合并到主工作树的文件夹，没登记主工作树时用第一个；任一工作树的项目分组都算", () => {
    const tree = (id: string, repo: string, worktree: boolean): Project =>
      ({ ...project(id), repository: { id: repo, root: "/" + id, worktree } });
    const projects = [
      { ...tree("a-ui", "repo", true), group: { id: "G", name: "组" } }, project("plain"), tree("a", "repo", false), tree("b-1", "other", true), tree("b-2", "other", true),
    ];
    expect(outline(projects, [session("ui", "a-ui"), session("main", "a"), session("b", "b-2"), session("p", "plain")]))
      .toEqual(["组{a: ui main}", "plain: p", "b-1: b"]);
    expect(folderOf(projects, projects[0]!).name).toBe("a");
  });
});

describe("chatGroups", () => {
  const member = (hostId: string, name: string, updatedAt: number) => ({ hostId, session: session(name, "a", { group: { id: "G", name, updatedAt } }) });

  it("各台电脑上的名字不同时取最后改的，并给出要改正的电脑", () => {
    expect(chatGroups([member("m1", "旧", 1), member("m2", "新", 2), member("m1", "旧", 1), { hostId: "m3", session: session("x", "a") }]))
      .toEqual([{ id: "G", name: "新", updatedAt: 2, outdated: ["m1"] }]);
    expect(chatGroups([member("m1", "同", 1), member("m2", "同", 2)])).toMatchObject([{ name: "同", outdated: [] }]);
  });
});

describe("withinTask", () => {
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

const treeOf = (list: Session[]) => taskTree(list.map((item) => item.id), recordOf(list));
const remoteChild = (id: string, sessionId: string) => session(id, "a", { delegatedFrom: { sessionId, delegationId: id, peerId: "p" } });

describe("byRecent", () => {
  const recent = (list: Session[], times: Record<string, number>) => text(byRecent(treeOf(list), (id) => times[id] ?? 0));

  it("最近活动的在前，跨电脑的子任务接在父任务下，它的活动也算父任务的", () => {
    expect(recent([session("old", "a"), session("new", "a"), session("root", "a"), remoteChild("k1", "root"), remoteChild("k2", "root")],
      { old: 1, new: 5, root: 2, k1: 3, k2: 9 })).toBe("root(k2 k1) new old");
  });

  it("父任务不在列表里时按普通任务排列；没有时间的在最后，保持原顺序", () => {
    expect(recent([session("x", "a"), session("y", "a"), remoteChild("lost", "gone")], { lost: 4 })).toBe("lost x y");
  });
});

describe("byActivity", () => {
  const SINCE = 100;
  const chat = (id: string): Partial<Session> => ({ group: { id, name: id, updatedAt: 1 } });
  const show = ({ groups, tasks }: TaskBlocks) => [...groups.map((group) => `${group.id}[${text(group.tasks)}]`), ...(tasks.length ? [text(tasks)] : [])].join(" ");

  /** 各分区里有什么，空的不列。时间没给时算最近的。 */
  function places(list: Session[], { needs = [], due = [], unread = [], busy = [], times = {}, snoozed = [] }: {
    needs?: string[]; due?: string[]; unread?: string[]; busy?: string[]; times?: Record<string, number>; snoozed?: string[];
  } = {}) {
    const at = Object.fromEntries(list.map(({ id }) => [id, times[id] ?? SINCE]));
    const sorted = sort(list, { needs, snoozed, times: at });
    const result = byActivity(sorted, recordOf(list), {
      needs, due: new Set(due), unread: new Set(unread), busy: new Set(busy), since: SINCE, activeAt: (id) => at[id]!,
    });
    return Object.fromEntries(Object.entries({
      later: text(sorted.later), needs: text(result.needs), pinned: text(result.pinned), review: show(result.review), running: show(result.running),
      recent: show(result.recent), earlier: show(result.earlier), dispatched: Object.entries(result.dispatched).map(([id, tasks]) => `${id}:${text(tasks)}`).join(" "),
    }).filter(([, value]) => value));
  }

  it("各种状态各归一处，都按最近活动排", () => {
    expect(places(["ask", "due", "done", "run", "new", "old", "older"].map((id) => session(id, "a")), {
      needs: ["ask"], due: ["due"], unread: ["done"], busy: ["run"], times: { done: 300, old: 99, older: 1 },
    })).toEqual({ needs: "ask", review: "done due", running: "run", recent: "new", earlier: "old older" });
  });

  it("符合几个分区时，依次是需要你、稍后提醒、置顶、提醒到期、运行中、未读", () => {
    const all = { due: ["x"], unread: ["x"], busy: ["x"], times: { x: 1 } };
    const place = (extra: Partial<Session>, state: Parameters<typeof places>[1]) => Object.keys(places([session("x", "a", extra)], state));
    expect(place({ snoozedUntil: 9, ...pin("global") }, { ...all, needs: ["x"], snoozed: ["x"] })).toEqual(["needs"]);
    expect(place({ snoozedUntil: 9, ...pin("global") }, { ...all, snoozed: ["x"] })).toEqual(["later"]);
    expect(place(pin("global"), all)).toEqual(["pinned"]);
    expect(place({}, all)).toEqual(["review"]);
    expect(place({}, { ...all, due: [] })).toEqual(["running"]);
    expect(place({}, { ...all, due: [], busy: [] })).toEqual(["review"]);
    expect(place({}, { times: all.times })).toEqual(["earlier"]);
  });

  it("只有全局置顶单独成区，按置顶时间排；机器置顶和项目置顶按普通对话归类", () => {
    expect(places([
      session("p1", "a", pin("global", 1)), session("p2", "a", pin("global", 2)), session("dev", "a", pin("device")), session("proj", "a", pin("project")),
    ], { times: { p1: 900, proj: 1 } })).toEqual({ pinned: "p2 p1", recent: "dev", earlier: "proj" });
  });

  it("子任务需要处理时单独进需要你，父任务留在自己的分区；子任务在跑或刚有活动，父任务也算", () => {
    const list = [
      session("root", "a"), session("kid", "a", from("root")), session("sub", "a", { kind: "subagent", parentSessionId: "kid" }), session("other", "a", from("root")),
      session("idle", "a"), session("child", "a", from("idle")),
    ];
    const times = { root: 1, sub: 1, other: 1, kid: 1, idle: 1, child: SINCE };
    expect(places(list, { needs: ["kid"], busy: ["kid"], times })).toEqual({ needs: "kid(sub)", running: "root(other)", recent: "idle(child)" });
    expect(places(list, { needs: ["root", "kid"], times })).toMatchObject({ needs: "root(other) kid(sub)" });
  });

  it("总管派出的收在总管下，需要处理、已置顶或提醒到期时才列出；总管和话题要处理时也进需要你", () => {
    const list = [
      boss("boss", "z"), session("topic", "z", { topicOf: "boss" }), session("run", "a", from("boss")), session("done", "a", from("boss")),
      session("ask", "a", from("boss")), session("top", "a", { ...from("boss"), ...pin("global") }), session("back", "a", from("boss")), session("next", "b", from("run")),
    ];
    expect(places(list, { needs: ["ask", "boss", "topic"], due: ["back"], unread: ["done"], busy: ["run"] }))
      .toEqual({ needs: "ask boss topic", pinned: "top", review: "back", recent: "next", dispatched: "boss:run done" });
  });

  it("对话分组整组放在成员中最靠前的分区，需要你、稍后提醒和置顶的成员不算", () => {
    const member = (id: string, extra: Partial<Session> = {}) => session(id, "a", { ...chat("G"), ...extra });
    expect(places([
      member("ask"), member("later", { snoozedUntil: 9 }), member("top", pin("global")), member("run"), member("new"), member("old"), session("solo", "a"), session("gone", "a"),
    ], { needs: ["ask"], snoozed: ["later"], busy: ["run", "solo"], times: { old: 1, gone: 1 } }))
      .toEqual({ needs: "ask", later: "later", pinned: "top", running: "G[run new old] solo", earlier: "gone" });
    expect(places([member("run"), member("done"), session("x", "a", chat("X")), session("y", "a", chat("Y"))], { unread: ["done"], busy: ["run"], times: { x: 1 } }))
      .toEqual({ review: "G[run done]", recent: "Y[y]", earlier: "X[x]" });
  });

  it("busy 只记真正在跑的，不含同组的其他成员", () => {
    const list = [session("run", "a", chat("G")), session("idle", "a", chat("G"))];
    const result = byActivity(sort(list), recordOf(list), { needs: [], due: new Set(), unread: new Set(), busy: new Set(["run"]), since: SINCE, activeAt: () => SINCE });
    expect([...result.busy]).toEqual(["run"]);
  });
});

describe("recentSince", () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 7, day, hour, minute).getTime();

  it("今天从本机零点算起，过了零点就换一天", () => {
    expect(recentSince("today", at(5, 23, 59))).toBe(at(5, 0));
    expect(recentSince("today", at(6, 0))).toBe(at(6, 0));
  });

  it("其余从现在往前推", () => {
    expect((["h12", "h24", "h48"] as const).map((range) => recentSince(range, at(5, 15)))).toEqual([at(5, 3), at(4, 15), at(3, 15)]);
  });

  it.each(["today", "h12", "h24", "h48"] as const)("%s：正好在起点的算最近，早一毫秒的算更早", (range) => {
    const since = recentSince(range, at(5, 15));
    const list = [session("in", "a"), session("out", "a")];
    const activeAt = (id: string) => id === "in" ? since : since - 1;
    const result = byActivity(sort(list), recordOf(list), { needs: [], due: new Set(), unread: new Set(), busy: new Set(), since, activeAt });
    expect([text(result.recent.tasks), text(result.earlier.tasks)]).toEqual(["in", "out"]);
  });
});

describe("needsEach", () => {
  function rows(list: [Session, ("waiting" | "error")?][], boards: Record<string, Board["items"]>) {
    const status = new Map(list.map(([item, value]) => [item.id, value]));
    return needsEach(treeOf(list.map(([item]) => item)), (id) => status.get(id), (id) => boards[id] && { count: boards[id].length, items: boards[id] })
      .map(({ id, note }) => id + (note ? `：${note}` : ""));
  }

  it("面板列出的审批仍由各任务单独列出，其余的决定归总管", () => {
    const list: [Session, "waiting"?][] = [[session("boss", "a")], [session("w1", "a", from("boss")), "waiting"], [session("other", "a"), "waiting"]];
    expect(rows(list, { boss: [{ text: "批准", sessionId: "w1" }] })).toEqual(["w1", "other"]);
    expect(rows(list, { boss: [{ text: "批准", sessionId: "w1" }, { text: "先发哪版", sessionId: "boss" }] })).toEqual(["boss：先发哪版", "w1", "other"]);
    // 所在的电脑没显示，只能从总管进去。
    expect(rows(list, { boss: [{ text: "远处的审批", sessionId: "far" }] })).toEqual(["boss：远处的审批", "w1", "other"]);
  });

  it("总管自己在等你时只列一行，它派出的出错不列", () => {
    expect(rows([[session("boss", "a"), "waiting"], [session("w1", "a", from("boss")), "error"]], { boss: [{ text: "先发哪版", sessionId: "boss" }] })).toEqual(["boss"]);
  });
});

describe("needsYou", () => {
  function rows(list: [Session, ("waiting" | "error")?][], agents: string[] = [], count = 4, covered: string[] = []) {
    const status = new Map(list.map(([item, value]) => [item.id, value]));
    return needsYou(treeOf(list.map(([item]) => item)), (id) => status.get(id), (id) => agents.includes(id) ? { count, items: covered.map((sessionId) => ({ text: "", sessionId })) } : undefined)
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
