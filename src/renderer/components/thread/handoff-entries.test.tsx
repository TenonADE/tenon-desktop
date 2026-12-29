// 交接在界面上的几处说明：输入框上方的提示、新对话开头、原对话末尾和任务卡。服务端渲染读取 store 的初始状态，测完还原。
import type { ContextSection, DelegationItem, Runtime, Session } from "@tenonade/protocol";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { createHost, LOCAL_HOST, useApp } from "@/state/store";
import { Composer } from "../composer";
import { ContextSections } from "./brief";
import { ContextRefreshCard } from "./context-refresh";
import { DelegationCard } from "./delegation-entries";
import { HandoffCard, HandoffTo } from "./handoff-entries";

vi.mock("@/theme", () => ({}));

const initial = { ...useApp.getInitialState() };
const session = (id: string, title: string): Session =>
  ({ type: "Session", id, title, projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} });
const codex = { type: "Runtime", id: "b", deviceId: "d", harness: "codex", accountId: "a", models: [], capabilities: { permissionModes: [] } } as unknown as Runtime;
const seed = (extra: Partial<SessionSlice> = {}) => Object.assign(useApp.getInitialState(), {
  hosts: { local: { ...createHost({ id: LOCAL_HOST, name: "本机" }), connection: { status: "open" }, runtimes: [codex] } },
  sessions: {
    s: { ...emptySlice("s"), session: session("s", "旧对话"), runStarted: true, stream: "live", ...extra },
    next: { ...emptySlice("next"), session: session("next", "新对话") },
    gone: { ...emptySlice("gone"), stream: "failed" },
  },
  selectedId: "s",
});
beforeEach(() => seed());
afterEach(() => void Object.assign(useApp.getInitialState(), initial));

const words = (node: ReactNode) => renderToStaticMarkup(node).replace(/<[^>]*>/g, "");

it("选了别的 Agent 后说明发送会怎样，可以预览和取消；正在跑时改为先停止或等结束", () => {
  useApp.getInitialState().handoffs = { s: { runtimeId: "b", config: {}, requestId: "q" } };
  const hint = words(<Composer />);
  expect(hint).toContain("发送后会在新对话里继续，由 Codex 接着做");
  expect(hint).toContain("预览");
  expect(hint).toContain("取消");
  seed({ activeTurnId: "t" });
  expect(words(<Composer />)).toContain("这一轮还没结束。先停止或等它结束，才能交给 Codex");
});

it("话题换 Agent 只说明发送后会换；说过话才提整理，都没有预览", () => {
  const topic = { ...session("s", "话题"), topicOf: "next" };
  useApp.getInitialState().handoffs = { s: { runtimeId: "b", config: {}, requestId: "q" } };
  seed({ session: topic });
  const blank = words(<Composer />);
  expect(blank).toContain("发送后换成 Codex");
  expect(blank).not.toMatch(/整理|预览|新对话/);
  seed({ session: topic, items: [{ type: "userMessage", id: "u", turnId: "t", status: "completed", text: "你好" }] });
  expect(words(<Composer />)).toContain("发送后换成 Codex，较早的上下文会整理");
});

it("整理卡片没有可看的内容时不能展开，有内容时可以", () => {
  const section: ContextSection = { kind: "recentMessages", count: 0, omitted: 0, estimatedTokens: 0, text: "" };
  const card = (sections: ContextSection[]) => renderToStaticMarkup(
    <ContextRefreshCard sessionId="s" item={{ type: "contextRefresh", id: "c", status: "completed", trigger: "manual", sections, estimatedTokens: 9 }} />);
  expect(card([section])).toContain("较早的上下文已整理");
  expect(card([section])).not.toContain("<button");
  expect(card([section, { ...section, text: "原文" }])).toContain("<button");
  expect(card([{ ...section, error: "没取到" }])).toContain("<button");
});

it("上下文分段正文包在独立浅底滚动容器里，限高 240px 且保留标题行复制按钮", () => {
  const sections: ContextSection[] = [
    { kind: "recentMessages", count: 2, omitted: 0, estimatedTokens: 120, text: "最近两轮对话" },
  ];
  const html = renderToStaticMarkup(<ContextSections sections={sections} sessionId="s" />);
  expect(html).toContain('aria-label="复制"');
  expect(html).toContain("bg-field");
  expect(html).toContain("tn-scroll-box");
  expect(html).toContain("max-h-[240px]");
  expect(html).toContain("最近两轮对话");
});

it("新对话开头写明来源，内容默认收起；原对话已删除时没有跳转", () => {
  const sections: ContextSection[] = [{ kind: "recentMessages", count: 1, omitted: 0, estimatedTokens: 5, text: "原文" }];
  const card = (fromSessionId: string) =>
    words(<HandoffCard sessionId="next" item={{ type: "handoff", id: "h", status: "completed", fromSessionId, sections, estimatedTokens: 1_200 }} />);
  expect(card("s")).toBe("接着“旧对话”继续带上了之前的对话约 1.2K token打开原对话");
  expect(card("gone")).toBe("接着另一个对话继续，它已经打不开了带上了之前的对话约 1.2K token");
});

it("原对话末尾和任务卡写明去向，目标已删除时不能点", () => {
  const to = (toSessionId: string) => renderToStaticMarkup(<HandoffTo sessionId="s" item={{ type: "handoffTo", id: "t", status: "completed", toSessionId }} />);
  expect(to("next")).toContain("已交给“新对话”接着做");
  expect(to("next")).not.toContain("disabled=");
  expect(to("gone")).toContain("已交给另一个对话接着做，它已经打不开了");
  expect(to("gone")).toContain("disabled=");
  const item = {
    type: "delegation", id: "work", turnId: "t", status: "running", task: "跑测试", notification: "after_turn", takenOverBy: "next",
    delegation: { type: "Delegation", id: "d1", parentSessionId: "s", childSessionId: "child", state: "running" },
  } as unknown as DelegationItem;
  expect(words(<DelegationCard sessionId="s" item={item} />)).toContain("现在由“新对话”接手");
});
