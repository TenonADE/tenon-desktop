// 位置记录跟着 useApp 走，任务来自模拟 daemon。
import type { QuestionItem } from "@tenonade/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newDraft, newTopic, openSuperAgentSettings, selectSession, setDraft, setPage, startClients } from "./actions";
import { goBack, goForward, neighbor, reachable, returnToParent, useNavigation, visitAt } from "./navigation";
import { shownHostIds, useShell } from "./shell";
import { flushInputs, setInput } from "./outbox";
import { childRequestKey, isSuperAgent, LOCAL_HOST, needSource, pageId, pendingCount, updateSlice, useApp } from "./store";

let a: string, b: string, c: string;

beforeAll(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  startClients(true);
  await vi.waitUntil(() => useApp.getState().sessionOrder.length > 3);
  [a, b, c] = useApp.getState().sessionOrder as [string, string, string];
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  newDraft({ hostId: LOCAL_HOST });
  useNavigation.setState({ visits: [{ at: 0, hostId: LOCAL_HOST }], index: 0 });
});

const here = () => useApp.getState().page ?? useApp.getState().selectedId ?? "home";
const trail = () => useNavigation.getState().visits.map(({ page, sessionId }) => page ?? sessionId ?? "home");
const can = (step: -1 | 1) => neighbor(useNavigation.getState(), useApp.getState(), shownHostIds(useApp.getState().hosts), step) !== undefined;

/** 让任务暂时不存在。 */
function without(id: string, run: () => void) {
  const { sessions } = useApp.getState();
  const { [id]: _, ...rest } = sessions;
  useApp.setState({ sessions: rest });
  try {
    run();
  } finally {
    useApp.setState({ sessions });
  }
}

describe("后退、前进和浏览记录", () => {
  it("从原生卡片返回保留前进记录，从其他页面直达详情也能回到正确父对话", () => {
    selectSession(a);
    selectSession(b);
    returnToParent(a);
    expect(here()).toBe(a);
    goForward();
    expect(here()).toBe(b);
    selectSession(c);
    selectSession(b);
    returnToParent(a);
    expect(here()).toBe(a);
  });

  it("从子 Agent 返回保留父对话阅读位置，点侧栏仍定位到待答的提问卡", () => {
    const parent = "s-parent";
    selectSession(parent);
    updateSlice(parent, slice => ({ ...slice, openBatch: "questions" }));
    try {
      selectSession("s-child");
      returnToParent(parent);
      expect(here()).toBe(parent);
      expect(useApp.getState().reveal).toBeUndefined();
      goForward();
      expect(here()).toBe("s-child");
      goBack();
      expect(useApp.getState().reveal).toBeUndefined();
      selectSession(parent);
      expect(useApp.getState().reveal?.sessionId).toBe(parent);
    } finally {
      updateSlice(parent, slice => ({ ...slice, openBatch: undefined }));
    }
  });

  it("Domo 自己和子 Agent 同时待答时，需要你只显示子 Agent 的待办", () => {
    const app = useApp.getState();
    const main = app.sessionOrder.find(id => app.sessions[id]?.hostId === LOCAL_HOST && isSuperAgent(app, id))!;
    const child = app.sessions["s-child"]!;
    const item: QuestionItem = {
      type: "question", id: "confirm", turnId: "t", parentItemId: "tool", status: "pending", prompt: "确认继续？",
      options: [], multiSelect: false, allowFreeText: true, secret: false,
    };
    const state = {
      ...app, sessionOrder: [main, "s-child"],
      sessions: {
        [main]: { ...app.sessions[main]!, openBatch: "main-questions" },
        "s-child": { ...child, session: { ...child.session!, parentSessionId: main }, items: [item], index: { confirm: 0 }, pendingRequests: [item.id] },
      },
    };
    expect(needSource(state, main)).toBe("s-child");
    expect(childRequestKey(state, main)).toBe("s-child/confirm");
    expect(pendingCount(state, main)).toBe(1);
  });

  it("记下任务、首页、插件页和设置页，可以来回走", () => {
    selectSession(a);
    setPage("plugins");
    setPage("settings");
    newDraft();
    expect(trail()).toEqual(["home", a, "plugins", "settings", "home"]);
    expect(can(1)).toBe(false);
    goBack();
    expect(here()).toBe("settings");
    goBack();
    goBack();
    expect(here()).toBe(a);
    goForward();
    expect(here()).toBe("plugins");
    expect(trail()).toHaveLength(5);
  });

  it("还没建的新话题和首页分开记，后退前进各自恢复；从话题直接去别处不多记首页", () => {
    const [one, two] = useApp.getState().sessionOrder.filter((id) => isSuperAgent(useApp.getState(), id)) as [string, string];
    const topics = () => useNavigation.getState().visits.map(({ sessionId, topic }) => topic ? "topic:" + topic : sessionId ?? "home");
    selectSession(one);
    newTopic(one);
    newTopic(two);
    selectSession(a);
    expect(topics()).toEqual(["home", one, "topic:" + one, "topic:" + two, a]);
    goBack();
    goBack();
    expect(useApp.getState()).toMatchObject({ selectedId: null, draft: { topic: { mainId: one } } });
    goBack();
    goBack();
    expect(useApp.getState().selectedId).toBeNull();
    expect(useApp.getState().draft.topic).toBeUndefined();
    goForward();
    goForward();
    expect(useApp.getState().draft.topic?.mainId).toBe(one);
    expect(topics()).toHaveLength(5);
    newDraft();
    expect(topics()).toEqual(["home", one, "topic:" + one, "home"]);
  });

  it("新对话记下电脑和项目：回到另一台电脑的那条，打开的是那台的草稿和项目；在原处换项目不多记", () => {
    const { hosts } = useApp.getState();
    const there = Object.keys(hosts).find((id) => id !== LOCAL_HOST)!;
    const [first, second] = hosts.local.projects.filter(({ kind }) => kind !== "scratch");
    const drafts = () => useNavigation.getState().visits.map(({ sessionId, hostId, projectId }) => sessionId ?? [hostId, projectId]);
    setDraft({ projectId: first!.id });
    setInput("$draft", { text: "本机写的", mentions: [] });
    setDraft({ projectId: second!.id });
    newDraft({ hostId: there, projectId: null });
    expect(drafts()).toEqual([[LOCAL_HOST, second!.id], [there, null]]);
    goBack();
    expect(useApp.getState()).toMatchObject({ selectedId: null, draft: { hostId: LOCAL_HOST, projectId: second!.id } });
    goForward();
    expect(useApp.getState().draft).toMatchObject({ hostId: there, projectId: null });
    // 从对话和新话题回去也一样，路上不多记。
    const topicOf = useApp.getState().sessionOrder.find((id) => isSuperAgent(useApp.getState(), id))!;
    newTopic(topicOf);
    visitAt(0);
    expect(useApp.getState().draft).toMatchObject({ hostId: LOCAL_HOST, projectId: second!.id });
    expect(useNavigation.getState()).toMatchObject({ index: 0, visits: { length: 3 } });
    // 没勾选显示的电脑上的新对话跳过。
    useShell.setState({ hiddenHosts: [there] });
    expect(reachable(useNavigation.getState(), useApp.getState(), shownHostIds(useApp.getState().hosts))).toEqual([0, 2]);
    useShell.setState({ hiddenHosts: [] });
    setInput("$draft", { text: "", mentions: [] });
    flushInputs();
  });

  it("同一台电脑换项目写了新对话后，回到以前那条仍是现在的项目，不配上旧项目", () => {
    const [first, second] = useApp.getState().hosts.local.projects.filter(({ kind }) => kind !== "scratch");
    newDraft({ projectId: first!.id });
    selectSession(a);
    newDraft({ projectId: second!.id });
    goBack();
    goBack();
    expect(useApp.getState()).toMatchObject({ selectedId: null, draft: { projectId: second!.id } });
    expect(useNavigation.getState().visits.map(({ projectId }) => projectId)).toEqual([second!.id, undefined, second!.id]);
  });

  it("空的新对话换了电脑还是同一条，记录里换成新的电脑", () => {
    const there = Object.keys(useApp.getState().hosts).find((id) => id !== LOCAL_HOST)!;
    newDraft({ hostId: there });
    expect(useNavigation.getState().visits).toMatchObject([{ hostId: there }]);
    expect(can(-1)).toBe(false);
  });

  it("新话题换过 Agent 和放行方式后，从记录重开仍是选过的；没动过的跟随主对话", () => {
    const main = useApp.getState().sessionOrder.find((id) => isSuperAgent(useApp.getState(), id))!;
    const { runtimeId } = useApp.getState().sessions[main]!.session!;
    const other = useApp.getState().hosts.local.runtimes.find(({ id }) => id !== runtimeId)!.id;
    newTopic(main);
    expect(useApp.getState().draft.runtimeId).toBe(runtimeId);
    selectSession(a);
    goBack();
    expect(useApp.getState().draft.runtimeId).toBe(runtimeId);
    setDraft({ runtimeId: other, config: { permissionMode: "full-access" } });
    newDraft();
    goBack();
    expect(useApp.getState().draft).toMatchObject({ runtimeId: other, config: { permissionMode: "full-access" }, topic: { mainId: main } });
    // 选过的 Agent 已经没有了，就回到主对话用的。
    newDraft();
    const { hosts } = useApp.getState();
    useApp.setState({ hosts: { ...hosts, local: { ...hosts.local, runtimes: hosts.local.runtimes.filter(({ id }) => id !== other) } } });
    goBack();
    expect(useApp.getState().draft.runtimeId).toBe(runtimeId);
    useApp.setState({ hosts });
  });

  it("总管的设置页记下是哪个总管，后退前进回到它；不再是总管时跳过", () => {
    const { sessionOrder, sessions } = useApp.getState();
    const agent = sessionOrder.find((id) => isSuperAgent(useApp.getState(), id))!;
    const other = sessionOrder.find((id) => id !== agent && !isSuperAgent(useApp.getState(), id))!;
    selectSession(agent);
    openSuperAgentSettings(agent);
    selectSession(other);
    expect(useNavigation.getState().visits.slice(1)).toMatchObject([{ sessionId: agent }, { page: "superAgent", sessionId: agent }, { sessionId: other }]);
    goBack();
    expect(useApp.getState()).toMatchObject({ page: "superAgent", selectedId: agent });
    expect(useNavigation.getState().visits).toHaveLength(4);
    goBack();
    expect(useApp.getState()).toMatchObject({ page: undefined, selectedId: agent });
    goForward();
    goForward();
    const slice = sessions[agent]!;
    useApp.setState({ sessions: { ...sessions, [agent]: { ...slice, session: { ...slice.session!, plugins: [] } } } });
    try {
      goBack();
      expect(useApp.getState()).toMatchObject({ page: undefined, selectedId: agent });
    } finally {
      useApp.setState({ sessions });
    }
  });

  it("插件整页记下所在的电脑，后退回来仍是原来那台", () => {
    const other = Object.keys(useApp.getState().hosts)[1]!;
    const local = pageId("local", "p", "board"), there = pageId(other, "p", "board");
    setPage(there);
    selectSession(a);
    setPage(local);
    expect(trail()).toEqual(["home", there, a, local]);
    goBack();
    goBack();
    expect(useApp.getState().page).toBe(there);
  });

  it("到头时不动，去新位置会清掉前进项", () => {
    goBack();
    expect(here()).toBe("home");
    selectSession(a);
    selectSession(b);
    goBack();
    selectSession(c);
    expect(trail()).toEqual(["home", a, c]);
    goForward();
    expect(here()).toBe(c);
  });

  it("连续停在同一位置只记一次", () => {
    selectSession(a);
    selectSession(a);
    setPage("settings");
    setPage("settings");
    expect(trail()).toEqual(["home", a, "settings"]);
  });

  it("最多保留 50 条", () => {
    for (let i = 0; i < 30; i++) {
      selectSession(a);
      selectSession(b);
    }
    expect(trail()).toHaveLength(50);
    expect(useNavigation.getState().index).toBe(49);
    expect(trail().at(-1)).toBe(b);
  });

  it("跳过不存在的任务，跳过后相邻的相同位置只算一个", () => {
    selectSession(a);
    selectSession(b);
    selectSession(a);
    without(b, () => {
      expect(reachable(useNavigation.getState(), useApp.getState(), ["local"])).toEqual([0, 3]);
      goBack();
      expect(here()).toBe("home");
      goForward();
      expect(here()).toBe(a);
      expect(can(1)).toBe(false);
    });
  });

  it("跳过没勾选显示的电脑上的任务和插件整页，正在看的位置保留", () => {
    const { hostId } = useApp.getState().sessions[a]!;
    setPage("settings");
    selectSession(a);
    setPage(`plugin:${hostId}/p/board`);
    useShell.setState({ hiddenHosts: [hostId] });
    try {
      expect(here()).toBe(`plugin:${hostId}/p/board`);
      goBack();
      expect(here()).toBe("settings");
      expect(can(1)).toBe(false);
    } finally {
      useShell.setState({ hiddenHosts: [] });
    }
    expect(can(1)).toBe(true);
  });

  it("从记录里跳转后，前后的记录不变", () => {
    selectSession(a);
    selectSession(b);
    selectSession(c);
    visitAt(1);
    expect(here()).toBe(a);
    goForward();
    expect(here()).toBe(b);
    visitAt(0);
    expect(here()).toBe("home");
    expect(trail()).toEqual(["home", a, b, c]);
  });
});
