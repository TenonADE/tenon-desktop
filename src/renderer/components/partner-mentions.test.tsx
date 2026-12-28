// @ 过搭档之后的显示：用户消息里的标签、和 Domo 概览里话题派出的任务。
import type { DelegationItem, Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { OverviewSections } from "./overview/sections";
import { MessageEntry } from "./thread/message-entry";

vi.mock("@/theme", () => ({}));

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const session = (id: string, extra: Partial<Session> = {}): Session =>
  ({ type: "Session", id, title: id, projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });
function seed(...sessions: [Session, ...DelegationItem[]][]) {
  const state = useApp.getInitialState();
  state.sessions = Object.fromEntries(sessions.map(([value, ...items]) => [value.id, { ...emptySlice(value.id), session: value, items }]));
  state.sessionOrder = sessions.map(([{ id }]) => id);
}
const work = (parent: string, task: string): DelegationItem => ({
  type: "delegation", id: task, turnId: "t", status: "running", task, notification: "after_turn",
  delegation: { type: "Delegation", id: task, rootSessionId: parent, parentSessionId: parent, childSessionId: "c", depth: 1, deviceId: "d", runtimeId: "r", projectId: "p", state: "running", revision: 0 },
});
const words = (html: string) => html.replace(/<[^>]*>/g, "");

it("用户消息里只把 @ 过的搭档标成标签", () => {
  seed([session("s")]);
  const item: UserMessageItem = { type: "userMessage", id: "u", turnId: "t", status: "completed", text: "让 @审查 看看，@路人 不用", partners: [{ id: "a", name: "审查" }] };
  const html = renderToStaticMarkup(<MessageEntry sessionId="s" item={item} />);
  expect(html.match(/<span data-partner[^>]*>[^<]*/g)).toEqual([expect.stringMatching(/>@审查$/)]);
  expect(words(html)).toContain("让 @审查 看看，@路人 不用");
});

it("Domo 的概览列出话题派出的任务，写明是哪个话题，不列别的 Domo 的", () => {
  seed([session("domo"), work("domo", "直接派的")], [session("定价", { topicOf: "domo" }), work("定价", "查竞品")],
    [session("别处", { topicOf: "other" }), work("别处", "无关的")]);
  const html = words(renderToStaticMarkup(<OverviewSections sessionId="domo" />));
  expect(html).toMatch(/一起做的任务2.*直接派的.*来自话题“定价”.*查竞品/);
  expect(html).not.toContain("无关的");
  expect(words(renderToStaticMarkup(<OverviewSections sessionId="定价" />))).not.toContain("来自话题");
});
