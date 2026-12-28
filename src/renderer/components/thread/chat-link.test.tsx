// 回复里的对话链接：只认两种写法，找得到才能点。服务端渲染读取 store 的初始状态，测完还原。
import type { DelegationItem, DelegationState, Session } from "@tenonade/protocol";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { createHost, LOCAL_HOST, useApp } from "@/state/store";
import { DelegationCard } from "./delegation-entries";
import { Markdown } from "./markdown";
import { ThreadContext } from "./scope";
import { TopicResult } from "./topic-entries";

vi.mock("@/theme", () => ({}));
// 服务端渲染点不了展开，这里一律按展开的画。
vi.mock("./scope", async (load) => ({ ...await load<typeof import("./scope")>(), useExpanded: () => [true, () => {}] }));

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const session = (id: string): Session => ({ type: "Session", id, projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} });
const card = (state: DelegationState, extra: object = {}, item: object = {}) => ({
  type: "delegation", id: "work", turnId: "t", status: "running", task: "跑测试", notification: "after_turn", ...item,
  delegation: { type: "Delegation", id: "d1", parentSessionId: "s", childSessionId: "child", state, ...extra },
}) as unknown as DelegationItem;

function show(text: string, items: DelegationItem[] = [], other?: Partial<SessionSlice>) {
  useApp.getInitialState().hosts = { local: { ...createHost({ id: LOCAL_HOST, name: "本机" }), connection: { status: "open" } } };
  useApp.getInitialState().sessions = {
    s: { ...emptySlice("s"), session: session("s"), items },
    ...(other && { other: { ...emptySlice("other"), session: session("other"), runStarted: true, stream: "live", ...other } }),
  };
  return renderToStaticMarkup(<ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}><Markdown id="m" text={text} /></ThreadContext>);
}
const words = (html: string) => html.replace(/<[^>]*>/g, "");

it("派出的任务显示标题和状态", () => {
  const link = "[跑测试](tenon://delegation/d1)";
  expect(words(show(link, [card("running")]))).toBe("跑测试运行中");
  expect(words(show(link, [card("awaiting_input")]))).toBe("跑测试等你");
  expect(words(show(link, [card("running", {}, { pending: [{}] })]))).toBe("跑测试等你");
  expect(words(show(link, [card("completed")]))).toBe("跑测试完成");
  expect(words(show(link, [card("failed")]))).toBe("跑测试出错");
});

it("ID 里的中文和空格按编码后的写法也能找到", () => {
  const link = `[核对](tenon://delegation/${encodeURIComponent("核对 1")})`;
  expect(words(show(link, [card("completed", { id: "核对 1" })]))).toBe("核对完成");
});

it("还没建好对话的不能点", () => {
  const html = show("[跑测试](tenon://delegation/d1)", [card("queued", { childSessionId: undefined, permissionRequest: {} })]);
  expect(words(html)).toBe("跑测试等你");
  expect(html).toContain("disabled");
});

it("其他对话按它自己的状态显示", () => {
  expect(words(show("[日志](tenon://session/other)", [], { activeTurnId: "t" }))).toBe("日志运行中");
  expect(words(show("[日志](tenon://session/other)", [], { activeTurnId: "t", stream: undefined }))).toBe("日志未同步");
  expect(words(show("[日志](tenon://session/other)", [], { lastTurn: { status: "completed", seq: 1 } }))).toBe("日志完成");
});

it("找不到的和其他写法只显示标题", () => {
  for (const href of ["tenon://delegation/gone", "tenon://session/gone", "tenon://pair?x=1", "tenon://session/a/b", "javascript:alert(1)"]) {
    const html = show(`[标题](${href})`, [card("running")]);
    expect(words(html)).toBe("标题");
    expect(html).not.toMatch(/<(a|button)\b/);
  }
});

it("别人交回的原文里，任务链接不按当前对话查，对话链接照常", () => {
  const text = "[核对](tenon://delegation/d1)，[日志](tenon://session/other)";
  show("", [card("completed")], { activeTurnId: "t" });
  const receipt = { turnId: "t1", revision: 1, status: "completed", text, summary: { submitted: true, outcome: "done", text } };
  const result = { type: "topicResult", id: "r", status: "completed", topicSessionId: "topic", mainSessionId: "s", revision: 1, conclusion: text, recordPath: "/r", noEvidenceReason: "无" } as const;
  const render = (node: ReactNode, sessionId = "s") => words(renderToStaticMarkup(<ThreadContext value={{ sessionId, liveTurns: [], hold() {} }}>{node}</ThreadContext>));
  expect(render(<DelegationCard sessionId="s" item={card("completed", {}, { receipt })} />)).toContain("核对，日志运行中");
  expect(render(<TopicResult sessionId="s" item={result} />)).toContain("核对，日志运行中");
  // 话题自己的结论在话题里照常查。
  useApp.getInitialState().sessions.topic = { ...emptySlice("topic"), session: session("topic"), items: [card("completed")] };
  expect(render(<TopicResult sessionId="topic" item={result} />, "topic")).toContain("核对完成，日志运行中");
});
