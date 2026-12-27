// 每轮和每步的用时：缺时间的不显示，短步骤不显示，同一轮不写两遍。
import type { SessionItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import * as usageState from "@/state/usage";
import { hourMinute } from "@/lib/ago";
import { ThreadContext } from "./scope";
import { StepTime } from "./steps";
import type { TurnEndItem } from "@/lib/group-timeline";
import { TurnEnd } from "./turn-end";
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

  it("完成时刻取本轮结束时间，累计费用只在匹配的最新轮显示", () => {
    const endedAt = NOW - 180_000;
    const time = { startedAt: endedAt - 203_000, endedAt };
    const usage = { runId: "r", inputTokens: 1, outputTokens: 4, costUsd: 1.46 };
    const stats = (id: string) => renderToStaticMarkup(<TurnStats sessionId="s" turnId={id} />).replace(/<[^>]*>/g, "");
    show({ turnTimes: { old: time, t: time }, usage });
    const label = hourMinute(endedAt) + " · 用时 3 分 23 秒";
    expect(stats("old")).toBe(label);
    expect(stats("t")).toBe(label + " · 累计 $1.46");
    show({ turnTimes: { t: time }, usage, items: [
      { type: "contextRefresh", id: "c", status: "completed", trigger: "manual", estimatedTokens: 1, sections: [] },
    ] });
    expect(stats("t")).toBe(label + " · 整理后累计 $1.46");
    show({ turnTimes: { t: { endedAt } }, usage: { ...usage, runId: "other" } });
    expect(stats("t")).toBe(hourMinute(endedAt));
  });

  it("一轮达到一小时后只显示小时和分钟，秒不进位", () => {
    const endedAt = new Date(2026, 11, 27, 16, 47).getTime();
    for (const [seconds, label] of [[3599, "59 分 59 秒"], [3600, "1 小时 0 分"], [7665, "2 小时 7 分"]] as const) {
      show({ turnTimes: { t: { startedAt: endedAt - seconds * 1000, endedAt } } });
      const html = renderToStaticMarkup(<TurnStats sessionId="s" turnId="t" />);
      expect(html.replace(/<[^>]*>/g, "")).toBe("16:47 · 用时 " + label);
    }
  });

  it("缺少结束时间时不补时刻，仍能查看该轮已经报告的输出", () => {
    show({ turnTimes: { t: { startedAt: NOW } } });
    const records = vi.spyOn(usageState, "useRecords").mockReturnValue([{
      sessionId: "s", runtimeId: "a", runId: "r", turnId: "t", request: { at: NOW, inputTokens: 7, outputTokens: 20 },
    }]);
    const html = renderToStaticMarkup(<TurnStats sessionId="s" turnId="t" />);
    records.mockRestore();
    expect(html).not.toContain("<time");
    expect(html).toContain('aria-label="输出 20 token"');
  });

  it("正在回复沿用九点动画，显示已用时间，不提前写完成时间", () => {
    show({ activeTurnId: "t", items: [{ ...reply, status: "running" } as SessionItem], turnTimes: { t: { startedAt: NOW - 9_420_000 } } });
    const html = renderToStaticMarkup(<TurnStatus sessionId="s" />);
    expect(html).toContain("tn-nine");
    expect(html.replace(/<[^>]*>/g, "")).toBe("2 小时 37 分 · 处理中");
    expect(html).not.toContain("<time");
  });

  it("重新打开应用后，进行中的一轮从真正开始时算起", () => {
    show({ activeTurnId: "t", turnTimes: { t: { startedAt: NOW - 42_000 } } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).toContain("42 秒");
    show({ activeTurnId: "t", turnTimes: { t: {} } });
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).not.toContain("秒");
  });

  it("中断和失败的一轮没有回复时也写结果和用时，只写在末行", () => {
    show({ turnTimes: { t: { startedAt: NOW - 8_000, endedAt: NOW } }, lastTurn: { status: "cancelled", seq: 1 } });
    const end = (value: TurnEndItem["end"]) => renderToStaticMarkup(<TurnEnd sessionId="s" item={{ type: "turnEnd", id: "end:t", turnId: "t", ...(value && { end: value }) }} />);
    expect(end({ status: "cancelled" })).toMatch(/已中断.*8 秒/);
    const failed = end({ status: "failed", reason: "Weekly limit reached", error: { kind: "quota_exhausted" } });
    expect(failed).toMatch(/额度已用完.*Weekly limit reached.*8 秒/);
    expect(failed).toContain('role="alert"');
    expect(renderToStaticMarkup(<TurnStatus sessionId="s" />)).toBe("");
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
  it("等过批准的从批准时算起", () => {
    show({ decidedAt: { x: NOW - 3_000 } });
    const step = { type: "tool", id: "x", turnId: "t", status: "running", kind: "execute", title: "跑", rawInput: null, locations: [], content: [], startedAt: NOW - 60_000 };
    const text = (node: unknown) => renderToStaticMarkup(
      <ThreadContext value={{ sessionId: "s", hold: () => {}, liveTurns: [] }}><StepTime step={node as never} /></ThreadContext>).replace(/<[^>]*>/g, "");
    expect(text(step)).toBe("3 秒");
    expect(text({ ...step, status: "completed", endedAt: NOW })).toBe("3 秒");
  });
  it("已结束却没有结束时间，或没有开始时间时不写", () => {
    expect(time({ startedAt: NOW - 5_000 }, "cancelled")).toBe("");
    expect(time({ endedAt: NOW })).toBe("");
  });
});
