// 每轮和每步的用时：缺时间的不显示，短步骤不显示，同一轮不写两遍。
import type { SessionItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { StepTime } from "./steps";
import { TurnStats } from "./turn-stats";
import { TurnStatus } from "./turn-status";

const NOW = 1_800_000_000_000;
const initial = { ...useApp.getInitialState() };
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); Object.assign(useApp.getInitialState(), initial); });

const show = (slice: Partial<SessionSlice>) => {
  useApp.getInitialState().sessions = { s: { ...emptySlice("s"), runStarted: true, latestTurn: { id: "t", runId: "r" }, ...slice } };
};
const reply = { type: "agentMessage", id: "m", turnId: "t", status: "completed", text: "好了" } as SessionItem;

describe("每轮用时", () => {
  it("对方不提供用量时仍写用时，缺少结束时间时不写", () => {
    show({ items: [reply], turnTimes: { t: { startedAt: NOW - 95_000, endedAt: NOW } } });
    expect(renderToStaticMarkup(<TurnStats sessionId="s" turnId="t" />)).toContain("1 分 35 秒");
    show({ items: [reply], turnTimes: { t: { startedAt: NOW - 95_000 } } });
    expect(renderToStaticMarkup(<TurnStats sessionId="s" turnId="t" />)).toBe("");
  });

  it("重新打开应用后，进行中的一轮从真正开始时算起", () => {
    show({ activeTurnId: "t", turnTimes: { t: { startedAt: NOW - 42_000 } } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).toContain("42 秒");
    show({ activeTurnId: "t", turnTimes: { t: {} } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).not.toContain("秒");
  });

  it("中断和失败的一轮没有回复时在状态里写用时，有回复时只写在回复末尾", () => {
    const turnTimes = { t: { startedAt: NOW - 8_000, endedAt: NOW } };
    show({ turnTimes, lastTurn: { status: "cancelled", seq: 1 } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).toContain("已中断 · 用时 8 秒");
    show({ turnTimes, lastTurn: { status: "failed", reason: "x", seq: 1 } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).toContain("用时 8 秒");
    show({ turnTimes, items: [reply], lastTurn: { status: "cancelled", seq: 1 } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).not.toContain("用时");
  });
});

describe("步骤用时", () => {
  const time = (times: { startedAt?: number; endedAt?: number }, status = "completed") => {
    const step = { type: "tool", id: "x", turnId: "t", status, kind: "execute", title: "跑", command: "pnpm test", rawInput: null, locations: [], content: [], ...times };
    return renderToStaticMarkup(<StepTime step={step as never} />).replace(/<[^>]*>/g, "");
  };
  it("满一秒才写，进行中从开始时算起", () => {
    expect(time({ startedAt: NOW - 31_000, endedAt: NOW })).toBe("31 秒");
    expect(time({ startedAt: NOW - 999, endedAt: NOW })).toBe("");
    expect(time({ startedAt: NOW - 5_000 }, "running")).toBe("5 秒");
    expect(time({ startedAt: NOW - 500 }, "running")).toBe("");
  });
  it("已结束却没有结束时间，或没有开始时间时不写", () => {
    expect(time({ startedAt: NOW - 5_000 }, "cancelled")).toBe("");
    expect(time({ endedAt: NOW })).toBe("");
  });
});
