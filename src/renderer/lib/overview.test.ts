import type { ItemStatus, SessionItem, ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { isCommand, keepSame, lastEdit, latestPlan, sameCommand, splitCommands } from "./overview";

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
