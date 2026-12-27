import { describe, expect, it } from "vitest";
import { deriveRowStatus, mostUrgent, needOf, rowFacts, type RowFacts } from "./row-status";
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

  it("按 等待你 → 错误 → 运行中 → 后台 → 中断 → 启动中 → 未读 的优先级取第一个", () => {
    const order = ["waiting", "failed", "running", "background", "interrupted", "starting", "unread"] as const;
    const expected = ["waiting", "error", "running", "background", "interrupted", "starting", "unread"];
    order.forEach((fact, index) => {
      // 打开这一项以及所有更低优先级的项，结果仍是这一项。
      const facts = { ...none };
      for (const lower of order.slice(index)) facts[lower] = true;
      expect(deriveRowStatus(facts)).toBe(expected[index]);
    });
  });
});

describe("提醒到期", () => {
  it("显示成未读，盖过已经看过的出错和中断；等你处理和运行中仍优先", () => {
    expect(deriveRowStatus({ ...none, due: true })).toBe("unread");
    expect(deriveRowStatus({ ...none, due: true, failed: true, interrupted: true })).toBe("unread");
    expect(deriveRowStatus({ ...none, due: true, waiting: true })).toBe("waiting");
    expect(deriveRowStatus({ ...none, due: true, running: true })).toBe("running");
  });
});

describe("mostUrgent", () => {
  it("取最要紧的，没有要让人看到的状态时为 undefined", () => {
    expect(mostUrgent(["idle", "unread", "running", "waiting", "error"])).toBe("waiting");
    expect(mostUrgent(["unread", "running"])).toBe("running");
    expect(mostUrgent(["idle", "interrupted"])).toBeUndefined();
  });
});

describe("rowFacts", () => {
  it("完成的一轮晚于已读位置才算未读", () => {
    const slice = { ...emptySlice("s"), runStarted: true, lastTurn: { status: "completed" as const, seq: 10 } };
    expect(rowFacts(slice, 9).unread).toBe(true);
    expect(rowFacts(slice, 10).unread).toBe(false);
  });

  it("有待审批时为等待你，即使这一轮仍在运行", () => {
    const slice = { ...emptySlice("s"), runStarted: true, activeTurnId: "t", pendingRequests: ["a"] };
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

describe("needOf", () => {
  const failed = { ...emptySlice("s"), runStarted: true, lastTurn: { status: "failed" as const, seq: 10 } };

  it("失败的一轮没看过才需要用户，看过后行上仍标出错，再次失败重新算", () => {
    expect(needOf(failed, 9)).toBe("error");
    expect(needOf(failed, 10)).toBeUndefined();
    expect(deriveRowStatus(rowFacts(failed, 10))).toBe("error");
    expect(needOf({ ...failed, lastTurn: { status: "failed", seq: 14 } }, 10)).toBe("error");
    expect(needOf({ ...failed, activeTurnId: "t2" }, 9)).toBeUndefined();
  });

  it("待答的请求看过也还在；新回复不算", () => {
    expect(needOf({ ...failed, pendingRequests: ["a"] }, 99)).toBe("waiting");
    expect(needOf({ ...failed, openBatch: "q" }, 99)).toBe("waiting");
    expect(deriveRowStatus(rowFacts({ ...failed, openBatch: "q" }, 99))).toBe("waiting");
    expect(needOf({ ...failed, lastTurn: { status: "completed", seq: 10 } }, 0)).toBeUndefined();
  });

  it("上级 Agent 正在判断的审批不算，交还后才算", () => {
    const item = { type: "approval" as const, id: "a", turnId: "t", parentItemId: "p", status: "pending" as const, prompt: "", options: ["allowOnce"] as ["allowOnce"] };
    const waiting = { ...emptySlice("s"), pendingRequests: ["a"], index: { a: 0 } };
    expect(needOf({ ...waiting, items: [{ ...item, reviewingSession: "root" }] }, 0)).toBeUndefined();
    expect(needOf({ ...waiting, items: [item] }, 0)).toBe("waiting");
  });

  it("不遍历历史条目", () => {
    const slice = { ...failed, get items(): never { throw new Error("读了历史条目"); } };
    expect(needOf(slice, 9)).toBe("error");
    expect(needOf(slice, 10)).toBeUndefined();
  });
});
