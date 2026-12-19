import { describe, expect, it } from "vitest";
import { deriveRowStatus, rowFacts, type RowFacts } from "./row-status";
import { emptySlice } from "../state/session-reducer";

const none: RowFacts = {
  waiting: false,
  failed: false,
  running: false,
  interrupted: false,
  background: false,
  starting: false,
  unread: false,
};

describe("deriveRowStatus", () => {
  it("没有任何事实时为 idle", () => {
    expect(deriveRowStatus(none)).toBe("idle");
  });

  it("按 等待你 → 错误 → 运行中 → 中断 → 后台 → 启动中 → 未读 的优先级取第一个", () => {
    const order = ["waiting", "failed", "running", "interrupted", "background", "starting", "unread"] as const;
    const expected = ["waiting", "error", "running", "interrupted", "background", "starting", "unread"];
    order.forEach((fact, index) => {
      // 打开这一项以及所有更低优先级的项，结果仍是这一项。
      const facts = { ...none };
      for (const lower of order.slice(index)) facts[lower] = true;
      expect(deriveRowStatus(facts)).toBe(expected[index]);
    });
  });
});

describe("rowFacts", () => {
  it("完成的一轮晚于已读位置才算未读", () => {
    const slice = { ...emptySlice("s"), runStarted: true, lastTurn: { status: "completed" as const, seq: 10 } };
    expect(rowFacts(slice, 9).unread).toBe(true);
    expect(rowFacts(slice, 10).unread).toBe(false);
  });

  it("有待审批时为等待你，即使这一轮仍在运行", () => {
    const slice = { ...emptySlice("s"), runStarted: true, activeTurnId: "t", pendingApprovals: ["a"] };
    expect(deriveRowStatus(rowFacts(slice, 0))).toBe("waiting");
  });

  it("运行中的一轮不看上一轮的失败", () => {
    const slice = {
      ...emptySlice("s"),
      runStarted: true,
      activeTurnId: "t2",
      lastTurn: { status: "failed" as const, seq: 3 },
    };
    expect(deriveRowStatus(rowFacts(slice, 0))).toBe("running");
  });

  it("Runtime 还没启动时为启动中", () => {
    expect(deriveRowStatus(rowFacts(emptySlice("s"), 0))).toBe("starting");
  });
});
