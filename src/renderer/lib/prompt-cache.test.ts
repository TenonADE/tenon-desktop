import { expect, it } from "vitest";
import { emptySlice, reduceSession, type SessionSlice } from "../state/session-reducer";
import { promptCache } from "./prompt-cache";

const slice: SessionSlice = {
  ...emptySlice("s"), stream: "live",
  session: { type: "Session", id: "s", runtimeId: "r", projectId: "p", kind: "main", config: {}, readOnly: false, canDelegate: false },
};
const usage = { runId: "r", inputTokens: 1, outputTokens: 1, lastRequestAt: 1000 };

it("上报时长优先；没有记录与没有时长、尚未同步分开处理", () => {
  expect(promptCache({ ...slice, usage: { ...usage, cacheTtlSeconds: 3600 } }, { harness: "claude" }))
    .toEqual({ expiresAt: 3601000, estimated: false });
  expect(promptCache(slice)).toBe("none");
  expect(promptCache({ ...slice, stream: "listed" })).toBe("unknown");
  expect(promptCache({ ...slice, usage }, { harness: "grok" })).toBe("unknown");
});

it.each([
  ["codex", "gpt-5.4", 300], ["codex", "gpt-5.5", 1800], ["codex", "gpt-6", 1800],
  ["claude", "opus", 300], ["agy", "gemini-3", 3600], ["pi", "openai-codex/gpt-6", 1800],
])("%s %s 缺时长时按模型估算", (harness, defaultModelId, seconds) => {
  expect(promptCache({ ...slice, usage }, { harness, defaultModelId })).toEqual({ expiresAt: 1000 + seconds * 1000, estimated: true });
});

it("原生分叉只在首轮前借用截点时间，子 Agent 不改变主线模型", () => {
  const forkedFrom = { sessionId: "p", at: { kind: "turn", id: "t" }, method: "native", throughSeq: 5,
    replayedTokens: 0, cache: { lastRequestAt: 20, cacheTtlSeconds: 300 } } as const;
  const fork = { ...slice, session: { ...slice.session!, forkedFrom } };
  expect(promptCache(fork)).toEqual({ expiresAt: 300020, estimated: true });
  const next = { ...fork, latestTurn: { id: "new", runId: "r" } };
  const event = { ...usage, type: "UsageUpdated", sessionId: "s", seq: 3, request: { at: 1000, model: "gpt-6", inputTokens: 1 } } as const;
  const main = reduceSession(next, event);
  const child = reduceSession(main, { ...event, seq: 4, request: { ...event.request, model: "gpt-5", subagent: true } });
  expect(promptCache(child, { harness: "codex" })).toEqual({ expiresAt: 1801000, estimated: true });
});

it("中转切走后保留已同步的时间，远端有新活动才失效", () => {
  const listed = { ...slice, stream: "listed" as const, runStarted: true, usage,
    latestTurn: { id: "t", runId: "r" }, turnTimes: { t: { endedAt: 2000 } } };
  const claude = { harness: "claude" };
  expect(promptCache(listed, claude, 2000)).toEqual({ expiresAt: 301000, estimated: true });
  expect(promptCache(listed, claude, 2001)).toBe("unknown");
});
