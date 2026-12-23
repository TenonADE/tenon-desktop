import type { SessionItem, UsageRecord, UsageRequest } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { costLabel, modelTime, totalOf, turnUsage } from "./usage";

const record = (request: Partial<UsageRequest>, turnId = "t1"): UsageRecord =>
  ({ sessionId: "s", runtimeId: "r", runId: "run", turnId, request: { at: 1, inputTokens: 0, ...request } });
const tool = (id: string, startedAt?: number, endedAt?: number): SessionItem =>
  ({ type: "tool", id, turnId: "t1", status: "completed", kind: "execute", title: id, rawInput: null, locations: [], content: [], startedAt, endedAt });

describe("用量合计", () => {
  it("命中率按输入算，写入缓存的算进输入，整轮合计按实际次数计", () => {
    expect(totalOf([
      record({ inputTokens: 10, cacheWriteTokens: 90, cacheReadTokens: 300, outputTokens: 5 }),
      record({ inputTokens: 100, cacheReadTokens: 500, outputTokens: 7, calls: 3 }),
    ])).toEqual({ requests: 4, input: 200, cached: 800, output: 12, hitRate: 0.8, partialOutput: false });
  });

  it("没有报告的数据不当作 0", () => {
    expect(totalOf([])).toBeUndefined();
    expect(totalOf([record({ inputTokens: 10 })])).toEqual({ requests: 1, input: 10, partialOutput: true });
    // 没有报告缓存的请求不拉低命中率。
    expect(totalOf([record({ inputTokens: 100, cacheReadTokens: 100 }), record({ inputTokens: 900 })])!.hitRate).toBe(0.5);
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
  const time = { startedAt: 0, endedAt: 20_000 };

  it("减去运行工具和等人确认的时间，重叠的只减一次", () => {
    const approval: SessionItem = {
      type: "approval", id: "ap", turnId: "t1", parentItemId: "a", status: "answered", prompt: "", options: ["allowOnce", "deny"], startedAt: 5_000, endedAt: 9_000,
    };
    const items = [tool("a", 2_000, 6_000), approval, tool("b", 12_000, 15_000), { ...tool("c", 0, 20_000), turnId: "t2" }];
    expect(modelTime(items, "t1", time)).toBe(10_000);
    expect(turnUsage([record({ outputTokens: 300 }), record({ outputTokens: 100 }), record({ outputTokens: 999 }, "t2"),
      record({ inputTokens: 5, subagent: true })], items, "t1", time)).toEqual({ duration: 20_000, output: 400, speed: 40 });
  });

  it("缺少时间就没有速度，不用整轮耗时代替", () => {
    const records = [record({ outputTokens: 400 })];
    expect(turnUsage(records, [], "t1", { startedAt: 0 })).toEqual({ output: 400 });
    expect(turnUsage(records, [tool("a", 1_000)], "t1", time)).toEqual({ duration: 20_000, output: 400 });
    expect(turnUsage([record({ inputTokens: 9 })], [], "t1", time)).toEqual({ duration: 20_000 });
  });
});
