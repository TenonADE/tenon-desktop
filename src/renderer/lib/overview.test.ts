import type { EndStatus, ItemStatus, PlanItem, SessionItem, ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { headerPlan, isCommand, keepSame, lastEdit, latestPlan, sameCommand, settleSteps, splitCommands } from "./overview";

const run = (id: string, status: ItemStatus = "completed", output = ""): ToolItem =>
  ({ type: "tool", id, turnId: "t", status, kind: "execute", title: "Bash", rawInput: null, locations: [], content: [], command: id, output });
const edit = (id: string, ...paths: string[]): ToolItem => ({
  ...run(id), kind: "edit", content: paths.map((path) => ({ type: "diff", path, hunks: [], additions: 1, deletions: 0, truncated: false })),
});
const plan = (id: string, ...steps: string[]): SessionItem =>
  ({ type: "plan", id, turnId: "t", status: "completed", steps: steps.map((text) => ({ text, status: "completed" })) });
const say = (text: string): SessionItem => ({ type: "agentMessage", id: "m", turnId: "t", status: "running", text });

describe("任务概览", () => {
  it("取最近一次列了步骤的计划，只有正文的方案不算", () => {
    expect(latestPlan([plan("p1", "a"), plan("p2", "b"), plan("p3")])?.id).toBe("p2");
    expect(latestPlan([say("好")])).toBeUndefined();
  });

  it("标题栏的计划：进行中显示，正常结束收起，出错或中断没做完时留到下一轮", () => {
    const doing = (steps: ItemStatus[], status: ItemStatus = "running"): PlanItem =>
      ({ type: "plan", id: "p", turnId: "t", status, steps: steps.map((step) => ({ text: step, status: step })) });
    const shown = (item: PlanItem, end?: EndStatus, turn = "t") =>
      !!headerPlan({ items: [item], latestTurn: { id: turn, runId: "r" }, turnEnds: end ? { t: { status: end } } : {} });
    const half = doing(["completed", "running"]);
    const all = doing(["completed", "completed"], "completed");
    expect([shown(half), shown(all), shown(doing(["running"], "cancelled"))]).toEqual([true, true, false]);
    expect([shown(half, "completed"), shown(half, "failed"), shown(half, "cancelled"), shown(all, "failed")]).toEqual([false, true, true, false]);
    expect(shown(half, "failed", "t2")).toBe(false);
  });

  it("出错或中断后，正在做的那一步改成这一轮的结果", () => {
    const steps = (["completed", "running", "pending"] as const).map((status) => ({ text: "a", status }));
    const after = (end?: EndStatus) => settleSteps(steps, end).map(({ status }) => status);
    expect(after()).toEqual(["completed", "running", "pending"]);
    expect(after("failed")).toEqual(["completed", "failed", "pending"]);
    expect(after("cancelled")).toEqual(["completed", "cancelled", "pending"]);
  });

  it("定位到最近一次改这个文件的步骤", () => {
    const edits = [edit("e1", "a.ts"), edit("e2", "a.ts", "b.ts"), edit("e3", "c.ts")];
    expect(lastEdit(edits, "a.ts")?.id).toBe("e2");
    expect(lastEdit(edits, "c.ts")?.id).toBe("e3");
  });

  it("没结束的和失败的命令单独列出，其余收起，新的在前", () => {
    const { shown, rest } = splitCommands([run("a"), run("b", "failed"), run("c", "cancelled"), run("d", "pending"), run("e", "running")]);
    expect(shown.map(({ id }) => id)).toEqual(["e", "d", "b"]);
    expect(rest.map(({ id }) => id)).toEqual(["c", "a"]);
  });

  it("回复和命令输出增加时沿用上一次的结果，状态变了才换", () => {
    const pick = (items: SessionItem[]) => items.filter(isCommand);
    const before = pick([run("a"), run("b", "running"), say("正")]);
    expect(keepSame(before, pick([run("a"), run("b", "running", "输出"), say("正在")]), sameCommand)).toBe(before);
    expect(keepSame(before, pick([run("a"), run("b", "failed")]), sameCommand)).not.toBe(before);
    expect(keepSame(before, pick([run("a"), run("b", "running"), run("c", "running")]), sameCommand)).toHaveLength(3);
  });
});
