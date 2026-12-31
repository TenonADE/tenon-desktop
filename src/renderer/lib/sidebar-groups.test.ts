import type { Project, Session, SessionPin } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import {
  agentsIn, byActivity, byRecent, canJoin, chatNeeds, chatPlace, foldTasks, folderOf, groupNames, groupTasks, inHost, inProjectGroup, leavingChats, needsYou, OTHER,
  recentSince, SCRATCH, sortTasks, taskTree, withinTask, type BoardItem, type ChatGroup, type FolderTasks, type ProjectGroup, type TaskFolder, type TaskNode,
} from "./sidebar-groups";

const project = (id: string, kind?: Project["kind"]): Project => ({ type: "Project", id, deviceId: "d", name: id, path: "/" + id, ...(kind ? { kind } : {}) });
const session = (id: string, projectId: string, extra: Partial<Session> = {}): Session =>
  ({ type: "Session", id, projectId, runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });

const recordOf = (list: Session[]) => Object.fromEntries(list.map((item) => [item.id, item]));
const text = (nodes: TaskNode[]): string => nodes.map((node) => node.id + (node.children.length ? `(${text(node.children)})` : "")).join(" ");
const boss = (id: string, projectId: string, extra: Partial<Session> = {}) => session(id, projectId, { plugins: [{ pluginId: "super-agent" }], ...extra });
const from = (sessionId: string): Partial<Session> => ({ delegatedFrom: { sessionId, delegationId: "d-" + sessionId } });
const pin = (scope: SessionPin["scope"], at = 1): Partial<Session> => ({ pin: { scope, at }, pinned: scope === "global" });

/** 归类。带 super-agent 的是总管，由它直接派出的是 dispatched，项目 ID 相同算同一个文件夹，times 是最近活动时间。 */
function sort(list: Session[], { snoozed = [], needs = [], times = {}, sent = {} }: {
  snoozed?: string[]; needs?: string[]; times?: Record<string, number>; sent?: Record<string, number>;
} = {}) {
  const sessions = recordOf(list);
  const order = list.map(({ id }) => id);
  const agents = agentsIn(order, sessions, (id) => !!sessions[id]?.plugins?.length);
  return sortTasks(order, sessions, {
    agents, dispatched: new Set(order.filter((id) => agents.has(sessions[id]?.delegatedFrom?.sessionId ?? ""))),
    folders: Object.fromEntries(list.map(({ id, projectId }) => [id, projectId])),
    snoozed: new Set(snoozed), needs: new Set(needs), activeAt: (id) => times[id] ?? 0, lastUserMessageAt: (id) => sent[id],
  });
}

/** 按项目排列，places 是各任务所在的电脑，没写的在 A。 */
function arrange(computers: Record<string, Project[]>, list: Session[], { places = {}, ...options }: Parameters<typeof sort>[1] & { places?: Record<string, string> } = {}) {
  const folders = Object.fromEntries(list.map(({ id, projectId }) => {
    const hostId = places[id] ?? "A";
    return [id, chatPlace(hostId, computers[hostId]!, projectId).folder];
  }));
  return groupTasks(Object.entries(computers).map(([id, projects]) => ({ id, projects })), sort(list, options), recordOf(list), folders);
}

const chatLine = (groups: ChatGroup[]) => groups.map((group) => `${group.id}[${text(group.tasks)}]`);
const folderLine = ({ id, pins, groups, tasks }: TaskFolder) => [
  `${id === SCRATCH ? "scratch" : id === OTHER ? "other" : id}:`, ...(pins.length ? [`置顶[${text(pins)}]`] : []), ...chatLine(groups), ...(tasks.length ? [text(tasks)] : []),
].join(" ");
const groupLine = ({ name, chats, folders }: ProjectGroup, line = folderLine) => `${name}{${[...chatLine(chats), ...folders.map(line)].join("; ")}}`;
const hostLines = ({ hosts }: FolderTasks, hostId = "A") => {
  const { pins, groups, folders } = hosts[hostId]!;
  return [...(pins.length ? [`置顶[${text(pins)}]`] : []), ...groups.map((group) => groupLine(group)), ...folders.map(folderLine)];
};

/** 一台电脑上的显示顺序，每行一处。 */
const outline = (projects: Project[], list: Session[], options?: Parameters<typeof sort>[1]) => hostLines(arrange({ A: projects }, list, options));

describe("sortTasks", () => {
  it("总管、话题、稍后提醒、全局置顶、总管派出的和其余各归一处，不重复", () => {
    const result = sort([
      boss("boss", "a", pin("global")), session("topic", "a", { topicOf: "boss", ...pin("global") }),
      session("later", "a", { snoozedUntil: 9, ...pin("global") }), session("top", "a", pin("global")), session("dev", "a", pin("device")), session("rest", "a"),
      session("sent", "a", from("boss")), session("kept", "a", { ...from("boss"), ...pin("project") }),
    ], { snoozed: ["later"] });
    expect({ ...result, agents: text(result.agents), topics: text(result.topics.boss!), later: text(result.later), pinned: text(result.pinned), tasks: text(result.tasks), dispatched: text(result.dispatched) })
      .toEqual({ agents: "boss", topics: "topic", later: "later", pinned: "top", tasks: "dev rest kept", dispatched: "sent" });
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

  it("同项目委派留在父对话下，跨项目单列，原生子 Agent 不进侧栏", () => {
    expect(outline([project("a"), project("b")], [
      boss("boss", "a"), session("helper", "a", { kind: "subagent", parentSessionId: "boss" }),
      session("worker", "a"), session("deep", "a", from("worker")), session("away", "b", from("worker")),
      session("local", "a", { kind: "subagent", parentSessionId: "worker" }),
      session("nested", "a", { kind: "subagent", parentSessionId: "local" }),
      session("orphan", "a", { kind: "subagent", parentSessionId: "unknown" }),
      session("sub", "b", { kind: "subagent", parentSessionId: "away" }),
    ])).toEqual(["a: worker(deep)", "b: away"]);
  });

  it("父任务不在列表里时按普通任务显示，例如父任务在另一台电脑上", () => {
    expect(outline([project("a")], [session("lost", "a", { parentSessionId: "gone" }), remoteChild("far", "elsewhere"), session("root", "a")]))
      .toEqual(["a: lost far root"]);
  });

  it("Domo 只看主对话最后的用户消息，空对话按创建时间排在后面", () => {
    const list = [
      boss("draft", "a", { createdAt: 50 }), boss("busy", "a", { createdAt: 10 }),
      boss("new", "b", { createdAt: 60 }), boss("recent", "b", { createdAt: 1 }),
      session("topic", "a", { topicOf: "busy" }), session("normal", "a"),
    ];
    const times = { busy: 100, topic: 200, normal: 500 };
    expect(text(sort(list, { times, sent: { recent: 30, busy: 20, topic: 200 } }).agents)).toBe("recent busy new draft");
    expect(text(sort(list, { times, sent: { recent: 30, busy: 40 } }).agents)).toBe("busy recent new draft");
  });

  it("总管解绑后，仍按它的话题认出来", () => {
    const list = [session("topic", "a", { topicOf: "boss" }), session("helper", "a", { kind: "subagent", parentSessionId: "topic" }), session("boss", "a")];
    expect(agentsIn(["topic"], recordOf(list), () => false)).toEqual(new Set(["boss"]));
    expect(sort(list)).toMatchObject({ tasks: [], agents: [{ id: "boss" }] });
    expect(withinTask((id) => recordOf(list)[id], "helper", "boss")).toBe(true);
  });
});

describe("groupTasks", () => {
  const chat = (id: string): Partial<Session> => ({ group: { id, name: id, updatedAt: 1 } });
  const grouped = (id: string, group = "G", name = "网站", updatedAt = 1): Project => ({ ...project(id), group: { id: group, name, updatedAt } });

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
    expect(outline([project("a"), grouped("b"), grouped("c")], [session("b1", "b")])).toEqual(["网站{b: b1; c:}", "a:"]);
  });

  it("有对话显示在置顶或稍后提醒里时记下来，空项目据此决定要不要提示", () => {
    const list = [session("top", "a", pin("global")), session("dev", "b", pin("device")), session("later", "c", { snoozedUntil: 5 })];
    const { folders } = arrange({ A: ["a", "b", "c", "d"].map((id) => project(id)) }, list, { snoozed: ["later"] }).hosts.A!;
    expect(folders.map(({ id, moved }) => [id, moved])).toEqual([["a", true], ["b", true], ["c", true], ["d", false]]);
  });

  it("同一仓库的子目录独立，其他工作树下同一相对路径仍然合并", () => {
    const app = (root: string, dir: string): Project => ({
      ...project(root + dir), repository: { id: "repo", root: "/" + root, worktree: root !== "main" },
    });
    const projects = [app("feat", "/apps/web"), app("main", ""), app("main", "/apps/admin"), app("main", "/apps/web")];
    expect(projects.map(p => folderOf(projects, p).id)).toEqual(["main/apps/web", "main", "main/apps/admin", "main/apps/web"]);
  });

  it("同一仓库的工作树合并到主工作树的文件夹，没登记主工作树时用第一个；任一工作树的项目分组都算", () => {
    const tree = (id: string, repo: string, worktree: boolean): Project =>
      ({ ...project(id), repository: { id: repo, root: "/" + id, worktree } });
    const projects = [
      { ...tree("a-ui", "repo", true), group: { id: "G", name: "组", updatedAt: 1 } }, project("plain"), tree("a", "repo", false), tree("b-1", "other", true), tree("b-2", "other", true),
    ];
    expect(outline(projects, [session("ui", "a-ui"), session("main", "a"), session("b", "b-2"), session("p", "plain")]))
      .toEqual(["组{a: ui main}", "plain: p", "b-1: b"]);
    expect(folderOf(projects, projects[0]!).name).toBe("a");
  });
});

describe("跨电脑和跨项目的分组", () => {
  const chat: Partial<Session> = { group: { id: "发布", name: "发布", updatedAt: 1 } };
  const grouped = (id: string, group = "G", name = "网站", updatedAt = 1): Project => ({ ...project(id), group: { id: group, name, updatedAt } });
  /** 各台电脑外面的项目分组，项目前写电脑。 */
  const sharedLines = ({ shared }: FolderTasks) => shared.map((group) => groupLine(group, (folder) => `${folder.hostId}/${folderLine(folder)}`));

  it("项目分组的成员在不同电脑时单列，不在各自电脑下重复；机器置顶仍在电脑下；名字取最后改的", () => {
    const result = arrange({ A: [project("x"), grouped("a")], B: [grouped("a", "G", "新网站", 2), grouped("b", "H", "工具")] }, [
      session("a1", "a"), session("b1", "a"), session("top", "a", pin("device")), session("b2", "b"),
    ], { places: { b1: "B", b2: "B" } });
    expect(sharedLines(result)).toEqual(["新网站{A/a: a1; B/a: b1}"]);
    expect(hostLines(result, "A")).toEqual(["置顶[top]", "x:"]);
    expect(hostLines(result, "B")).toEqual(["工具{b: b2}"]);
    // 收起时的状态和留下的对话按显示的位置算。
    expect(text(inHost(result.hosts.A!))).toBe("top");
    expect(text(inProjectGroup(result.shared[0]!))).toBe("a1 b1");
  });

  it("对话分组的成员在同一个项目分组的几个项目里时，放在各项目前面，不在项目里重复", () => {
    const list = [session("a1", "a", chat), session("a2", "a"), session("b1", "b", chat), session("p", "b", { ...chat, ...pin("project") })];
    const same = arrange({ A: [grouped("a"), grouped("b")] }, list);
    expect(hostLines(same)).toEqual(["网站{发布[a1 b1]; a: a2; b: 置顶[p]}"]);
    expect(same.hosts.A!.groups[0]!.folders.map(({ moved }) => moved)).toEqual([true, true]);
    expect(sharedLines(arrange({ A: [grouped("a")], B: [grouped("b")] }, list, { places: { b1: "B", p: "B" } }))).toEqual(["网站{发布[a1 b1]; A/a: a2; B/b: 置顶[p]}"]);
  });

  it("成员都在一个项目里时留在项目里；其他成员只是置顶或稍后提醒时，分组的位置不变", () => {
    const projects = [grouped("a"), grouped("b")];
    expect(outline(projects, [session("a1", "a", chat)])).toEqual(["网站{a: 发布[a1]; b:}"]);
    for (const extra of [pin("global"), pin("device"), { snoozedUntil: 9 }]) {
      expect(outline(projects, [session("a1", "a", chat), session("b1", "b", { ...chat, ...extra })], { snoozed: extra.snoozedUntil ? ["b1"] : [] }))
        .toContain("网站{发布[a1]; a:; b:}");
    }
  });

  it("成员暂时不在同一个项目分组时，各项目分别列出自己的", () => {
    const list = [session("a1", "a", chat), session("b1", "b", chat)];
    expect(outline([grouped("a"), project("b")], list)).toEqual(["网站{a: 发布[a1]}", "b: 发布[b1]"]);
    expect(outline([grouped("a"), grouped("b", "H", "工具")], list)).toEqual(["网站{a: 发布[a1]}", "工具{b: 发布[b1]}"]);
    // 两台电脑上的项目 ID 相同也不算同一个项目。
    const twin = arrange({ A: [project("a")], B: [project("a")] }, [list[0]!, session("b2", "a", chat)], { places: { b2: "B" } });
    expect([hostLines(twin, "A"), hostLines(twin, "B")]).toEqual([["a: 发布[a1]"], ["a: 发布[b2]"]]);
  });

  it("Domo 和话题留下的分组归属忽略，Domo 派出的置顶后才列出", () => {
    const sent = (id: string, extra?: Partial<Session>) => session(id, "a", { ...from("boss"), ...chat, ...extra });
    const result = arrange({ A: [project("a")] }, [boss("boss", "a", chat), session("topic", "a", { topicOf: "boss", ...chat }), sent("sent"), sent("top", pin("project"))]);
    expect(hostLines(result)).toEqual(["a: 置顶[top]"]);
  });

  it("canJoin：全部成员在同一个项目，或都在同一个项目分组里", () => {
    const [a, b, c] = [{ folder: "A/a", group: "G" }, { folder: "B/b", group: "G" }, { folder: "A/c" }];
    expect(canJoin(a, [a, b])).toBe(true);
    expect(canJoin(c, [c])).toBe(true);
    expect(canJoin(c, [a])).toBe(false);
    expect(canJoin(c, [{ folder: "A/d" }])).toBe(false);
    expect(canJoin(a, [a, c])).toBe(false);
    expect(canJoin(c, [])).toBe(true);
  });

  it("leavingChats：只有同组还有其他项目成员的才退出，留在分组里的项目不动", () => {
    const member = (id: string, groupId: string, folder: string) => ({ id, groupId, folder });
    const list = [member("a1", "发布", "A/a"), member("a2", "发布", "A/a"), member("b1", "发布", "B/b"), member("a3", "只在 a", "A/a")];
    const leaving = (...folders: string[]) => leavingChats(list, new Set(folders)).map(({ id }) => id);
    expect(leaving("A/a")).toEqual(["a1", "a2"]);
    expect(leaving("A/a", "B/b")).toEqual(["a1", "a2", "b1"]);
    expect(leaving("A/c")).toEqual([]);
  });

  it("groupNames：各台电脑上的名字不同时取最后改的，并给出要改正的电脑", () => {
    const member = (hostId: string, name: string, updatedAt: number) => ({ hostId, group: { id: "G", name, updatedAt } });
    expect(groupNames([member("m1", "旧", 1), member("m2", "新", 2), member("m1", "旧", 1), { hostId: "m3" }]))
      .toEqual([{ id: "G", name: "新", updatedAt: 2, outdated: ["m1"] }]);
    expect(groupNames([member("m1", "同", 1), member("m2", "同", 2)])).toMatchObject([{ name: "同", outdated: [] }]);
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
  /** 各分区里有什么，空的不列。时间没给时算最近的。 */
  function places(list: Session[], { needs = [], due = [], unread = [], busy = [], times = {}, snoozed = [] }: {
    needs?: string[]; due?: string[]; unread?: string[]; busy?: string[]; times?: Record<string, number>; snoozed?: string[];
  } = {}) {
    const at = Object.fromEntries(list.map(({ id }) => [id, times[id] ?? SINCE]));
    const sorted = sort(list, { needs, snoozed, times: at });
    const result = byActivity(sorted, {
      needs, due: new Set(due), unread: new Set(unread), busy: new Set(busy), since: SINCE, activeAt: (id) => at[id]!,
    });
    return Object.fromEntries(Object.entries({
      later: text(sorted.later), needs: text(result.needs), pinned: text(result.pinned), review: text(result.review), running: text(result.running),
      recent: text(result.recent), earlier: text(result.earlier), dispatched: text(sorted.dispatched),
    }).filter(([, value]) => value));
  }

  it("各种状态各归一处，都按最近活动排", () => {
    expect(places(["ask", "due", "done", "run", "new", "old", "older"].map((id) => session(id, "a")), {
      needs: ["ask"], due: ["due"], unread: ["done"], busy: ["run"], times: { done: 300, old: 99, older: 1 },
    })).toEqual({ needs: "ask", review: "done due", running: "run", recent: "new", earlier: "old older" });
  });

  it("符合几个分区时，依次是需要你、稍后提醒、置顶、提醒到期、未读、运行中", () => {
    const all = { due: ["x"], unread: ["x"], busy: ["x"], times: { x: 1 } };
    const place = (extra: Partial<Session>, state: Parameters<typeof places>[1]) => Object.keys(places([session("x", "a", extra)], state));
    expect(place({ snoozedUntil: 9, ...pin("global") }, { ...all, needs: ["x"], snoozed: ["x"] })).toEqual(["needs"]);
    expect(place({ snoozedUntil: 9, ...pin("global") }, { ...all, snoozed: ["x"] })).toEqual(["later"]);
    expect(place(pin("global"), all)).toEqual(["pinned"]);
    expect(place({}, all)).toEqual(["review"]);
    expect(place({}, { ...all, due: [] })).toEqual(["review"]);
    expect(place({}, { ...all, due: [], unread: [] })).toEqual(["running"]);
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
    expect(places(list, { needs: ["kid"], busy: ["kid"], times })).toEqual({ needs: "kid", running: "root(other)", recent: "idle(child)" });
    expect(places(list, { needs: ["root", "kid"], times })).toMatchObject({ needs: "root(other) kid" });
  });

  it("总管派出的不列出，全局置顶的例外；需要处理时和总管、话题一样进需要你", () => {
    const list = [
      boss("boss", "z"), session("topic", "z", { topicOf: "boss" }), session("run", "a", from("boss")), session("done", "a", from("boss")),
      session("ask", "a", from("boss")), session("top", "a", { ...from("boss"), ...pin("global") }), session("back", "a", from("boss")), session("next", "a", from("run")),
    ];
    expect(places(list, { needs: ["ask", "boss", "topic"], due: ["back"], unread: ["done"], busy: ["run"] }))
      .toEqual({ needs: "ask boss topic", pinned: "top", dispatched: "run(next) done ask back" });
  });

  it("同一个对话分组的成员各归各的分区", () => {
    const member = (id: string) => session(id, "a", { group: { id: "G", name: "G", updatedAt: 1 } });
    expect(places([member("run"), member("done"), member("old")], { unread: ["done"], busy: ["run"], times: { old: 1 } })).toEqual({ review: "done", running: "run", earlier: "old" });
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
    const result = byActivity(sort(list), { needs: [], due: new Set(), unread: new Set(), busy: new Set(), since, activeAt });
    expect([text(result.recent), text(result.earlier)]).toEqual(["in", "out"]);
  });
});

describe("needsYou", () => {
  type Need = "waiting" | "error";
  function rows(list: [Session, Need?][], boards: Record<string, BoardItem[]> = {}) {
    const status = new Map(list.map(([item, value]) => [item.id, value]));
    return needsYou(treeOf(list.map(([item]) => item)), (id) => status.get(id), (id) => boards[id])
      .map(({ id, note, count }) => id + (count > 1 ? `[${count}]` : "") + (note ? `：${note}` : ""));
  }

  it("等你的在前，出错的在后，子任务也列出", () => {
    expect(rows([
      [session("bad", "a"), "error"], [session("run", "a")],
      [session("root", "a")], [session("kid", "a", { parentSessionId: "root" }), "waiting"], [session("ask", "a"), "waiting"],
    ])).toEqual(["kid", "ask", "bad"]);
    expect(rows([[session("run", "a")]])).toEqual([]);
  });

  it("同一对话多个原生子 Agent 的审批合为一行，独立委派仍然单列", () => {
    const entries = [{ id: "sub", count: 1 }, { id: "worker", count: 1 }, { id: "sub2", count: 1 }, { id: "root", count: 1, note: "决定" }];
    expect(chatNeeds(entries, new Map([["sub", "root"], ["sub2", "root"]]))).toEqual([
      { id: "root", count: 3, note: "决定", native: true }, { id: "worker", count: 1 },
    ]);
  });

  it("面板列出的审批仍由各任务单独列出，其余的决定归总管", () => {
    const list: [Session, Need?][] = [[session("boss", "a")], [session("w1", "a", from("boss")), "waiting"], [session("other", "a"), "waiting"]];
    expect(rows(list, { boss: [{ text: "批准", sessionId: "w1" }] })).toEqual(["w1", "other"]);
    expect(rows(list, { boss: [{ text: "批准", sessionId: "w1" }, { text: "先发哪版", sessionId: "boss" }] })).toEqual(["boss：先发哪版", "w1", "other"]);
    // 所在的电脑没显示，只能从总管进去。
    expect(rows(list, { boss: [{ text: "远处的审批", sessionId: "far", itemId: "a1" }] })).toEqual(["boss：远处的审批", "w1", "other"]);
  });

  it("总管自己的审批计入件数，但不写成面板上的决定；同时有决定时写决定", () => {
    const list: [Session, Need?][] = [[session("boss", "a"), "waiting"]];
    const own = [{ text: "批准甲", sessionId: "boss", itemId: "a1" }, { text: "批准乙", sessionId: "boss", itemId: "a2" }];
    expect(rows(list)).toEqual(["boss"]);
    expect(rows(list, { boss: [] })).toEqual(["boss"]);
    expect(rows(list, { boss: own })).toEqual(["boss[2]"]);
    expect(rows(list, { boss: [...own, { text: "先发哪版", sessionId: "boss" }] })).toEqual(["boss[3]：先发哪版"]);
  });

  it("总管自己出错和派出的出错都列出", () => {
    const list: [Session, Need][] = [[session("boss", "a"), "error"], [session("w1", "a", from("boss")), "error"]];
    expect(rows(list, { boss: [] })).toEqual(["boss", "w1"]);
    expect(rows(list, { boss: [{ text: "先发哪版", sessionId: "boss" }] })).toEqual(["boss[2]：先发哪版", "w1"]);
  });
});
