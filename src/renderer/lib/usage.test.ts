import type { SessionItem, UsageRecord, UsageRequest } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { costLabel, requestSpeed, totalOf, turnUsage } from "./usage";

const record = (request: Partial<UsageRequest>, turnId = "t1"): UsageRecord =>
  ({ sessionId: "s", runtimeId: "r", runId: "run", turnId, request: { at: 1, inputTokens: 0, ...request } });

describe("用量合计", () => {
  it("命中率按输入算，写入缓存的算进输入，整轮合计按实际次数计", () => {
    expect(totalOf([
      record({ inputTokens: 10, cacheWriteTokens: 90, cacheReadTokens: 300, outputTokens: 5 }),
      record({ inputTokens: 100, cacheReadTokens: 500, outputTokens: 7, calls: 3 }),
    ])).toEqual({ requests: 4, input: 1000, fresh: 200, cached: 800, output: 12, hitRate: 0.8, partialOutput: false });
  });

  it("没有报告的数据不当作 0", () => {
    expect(totalOf([])).toBeUndefined();
    expect(totalOf([record({ inputTokens: 10 })])).toEqual({ requests: 1, input: 10, fresh: 10, partialOutput: true });
    // 没有报告缓存的请求不拉低命中率。
    expect(totalOf([record({ inputTokens: 100, cacheReadTokens: 100 }), record({ inputTokens: 800 })]))
      .toMatchObject({ input: 1000, fresh: 900, cached: 100, hitRate: 0.5 });
    expect(totalOf([record({ inputTokens: 100, cacheReadTokens: 0 }), record({ inputTokens: 800 })]))
      .toMatchObject({ input: 900, cached: 0, hitRate: 0 });
  });
});

it("费用标明从什么时候算起，Pi 只算本次运行", () => {
  const refresh = (status: "completed" | "failed"): SessionItem =>
    ({ type: "contextRefresh", id: "c", status, trigger: "manual", sections: [], estimatedTokens: 0 });
  expect(costLabel("claude", [refresh("failed")])).toBe("usage.cost");
  expect(costLabel("claude", [refresh("completed")])).toBe("usage.costSince");
  expect(costLabel("pi", [])).toBe("usage.costRun");
  expect(costLabel("pi", [refresh("completed")])).toBe("usage.costRun");
});

describe("输出速度", () => {
  const fast = record({ outputTokens: 60, durationMs: 1_500, firstTokenMs: 500 });
  const slow = record({ outputTokens: 60, durationMs: 3_000, firstTokenMs: 0 });
  const child = record({ outputTokens: 900, durationMs: 900, firstTokenMs: 400, subagent: true });

  it("扣掉等首字的时间后，生成满半秒才计算速度", () => {
    expect(requestSpeed(fast.request)).toBe(60);
    expect(requestSpeed(slow.request)).toBe(20);
    expect(requestSpeed(child.request)).toBe(1800);
    expect(requestSpeed({ ...child.request, durationMs: 899 })).toBeUndefined();
  });

  it("缺少任一计时或没有输出时不计算速度，也不参与合计", () => {
    for (const change of [{ durationMs: undefined }, { firstTokenMs: undefined }, { outputTokens: undefined },
      { outputTokens: 0 }, { durationMs: 501 }]) {
      const invalid = record({ ...fast.request, ...change });
      expect(requestSpeed(invalid.request)).toBeUndefined();
      expect(totalOf([invalid, slow])?.speed).toBe(20);
    }
    expect(turnUsage([record({ outputTokens: 400 })], "t1", { startedAt: 0, endedAt: 20_000 }))
      .toEqual({ duration: 20_000, output: 400 });
  });

  it("按主线生成时间加权，子 Agent 只计入用量", () => {
    expect(totalOf([fast, slow, child])).toMatchObject({ output: 1020, speed: 30 });
    expect(totalOf([child])?.speed).toBeUndefined();
  });

  it("进行中的一轮按已完成的主线请求计算，排除其他轮和子 Agent", () => {
    const records = [fast, slow, child, record(fast.request, "t2")];
    expect(turnUsage(records, "t1", { startedAt: 0 })).toEqual({ output: 120, speed: 30 });
    expect(turnUsage([...records, record({})], "t1")).toEqual({ speed: 30 });
  });
});
