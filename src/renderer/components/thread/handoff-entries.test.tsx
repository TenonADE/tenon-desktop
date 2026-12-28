// 交接在界面上的几处说明：输入框上方的提示、新对话开头、原对话末尾和任务卡。服务端渲染读取 store 的初始状态，测完还原。
import type { ContextSection, DelegationItem, Runtime, Session } from "@tenonade/protocol";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { createHost, LOCAL_HOST, useApp } from "@/state/store";
import { Composer } from "../composer";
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
