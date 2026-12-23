// 位置记录跟着 useApp 走，任务来自模拟 daemon。
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newDraft, selectSession, setPage, startClients } from "./actions";
import { goBack, goForward, neighbor, reachable, useNavigation, visitAt } from "./navigation";
import { shownHostIds, useShell } from "./shell";
import { pageId, useApp } from "./store";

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
  selectSession(null);
  useNavigation.setState({ visits: [{ at: 0 }], index: 0 });
});

const here = () => useApp.getState().page ?? useApp.getState().selectedId ?? "home";
const trail = () => useNavigation.getState().visits.map(({ page, sessionId }) => page ?? sessionId ?? "home");
const can = (step: -1 | 1) => neighbor(useNavigation.getState(), useApp.getState().sessions, shownHostIds(useApp.getState().hosts), step) !== undefined;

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
      expect(reachable(useNavigation.getState(), useApp.getState().sessions, ["local"])).toEqual([0, 3]);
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
