import type { BackgroundTask, DelegationItem, Session } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { BackgroundBar } from "./background-bar";

vi.mock("@/theme", () => ({}));

const initial = { ...useApp.getInitialState() };
afterEach(() => { Object.assign(useApp.getInitialState(), initial); });
const task: BackgroundTask = {
  id: "cmd", kind: "command", name: "跑测试", startedAt: Date.now() - 5000, stoppable: true, command: "pnpm test",
};
const card: DelegationItem = {
  type: "delegation", id: "work", task: "检查改动", notification: "after_turn", status: "running",
  delegation: { type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", depth: 1,
    deviceId: "m", runtimeId: "r", projectId: "p", state: "queued", revision: 0 },
};

function show(tasks?: BackgroundTask[], items: DelegationItem[] = [], online = true, canStop = true, live = online) {
  const state = useApp.getInitialState();
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main",
    readOnly: false, canDelegate: true, config: {}, background: tasks !== undefined, backgroundTasks: tasks?.length ? tasks : undefined };
  const host = initial.hosts.local;
  state.hosts = { ...initial.hosts, local: { ...host, features: { ...host.features, backgroundTasks: canStop },
    connection: { status: online ? "open" : "reconnecting" } } };
  state.sessions = { s: { ...emptySlice("s"), session, items, activeTurnId: "reply", stream: live ? "live" : "listed" } };
  return renderToStaticMarkup(<BackgroundBar id="s" />);
}

it("回复中显示完整命令提示和用时，只给协商过的可停任务显示按钮", () => {
  expect(show()).toBe("");
  const html = show([task]);
  expect(html).toContain('title="pnpm test"');
  expect(html).toContain("· 命令");
  expect(html).toContain("tabular-nums");
  expect(html).toContain("停止 跑测试");
  expect(show([task], [], true, false)).not.toContain("停止");
  expect(show([{ ...task, stoppable: false }])).not.toContain("停止");
});

it("有子对话才显示进入按钮，停止独立在外", () => {
  const agent = { ...task, kind: "subagent" as const, command: undefined };
  expect(show([agent]).match(/<button/g)).toHaveLength(1);
  expect(show([{ ...agent, childSessionId: "c" }])).toMatch(/<button.*子 Agent.*<\/button><button.*停止/);
});

it("本对话的委派并入计数，排队和等输入不用计时，不含已回报和其他对话", () => {
  expect(show(undefined, [card])).toContain("排队中");
  expect(show(undefined, [card])).not.toContain("<button");
  const update = (change: Partial<DelegationItem["delegation"]>) => ({ ...card, delegation: { ...card.delegation, ...change } });
  const waiting = show(undefined, [update({ state: "awaiting_input", childSessionId: "c" })]);
  expect(waiting).toMatch(/<button.*等待输入/);
  expect(waiting).not.toContain("停止");
  expect(show([task], [card, update({ state: "reported" }), update({ parentSessionId: "elsewhere" })])).toContain("2 项在后台运行");
});

it("旧端只有提示，离线不计时也不能点", () => {
  expect(show([])).toContain("后台还在运行");
  expect(show([])).toContain("activity-dots");
  expect(show([])).toContain("text-fg-muted");
  expect(show([])).not.toMatch(/button|tabular-nums|hop|text-status-background/);
  const offline = show([task], [], false);
  expect(offline).toContain("上次同步时，跑测试还在运行");
  expect(offline).not.toMatch(/button|tabular-nums/);
  expect(show([task], [card], false)).toContain("上次同步时，2 项还在运行");
  // 已重连，但会话还没追平。
  expect(show([task], [], true, true, false)).toBe(offline);
});
