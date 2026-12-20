import type { SessionItem, ToolItem, ToolKind } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { groupTimeline, summarizeTools } from "./group-timeline";

const tool = (id: string, kind: ToolKind, status: ToolItem["status"] = "completed"): ToolItem => ({
  type: "tool",
  id,
  turnId: "t",
  status,
  kind,
  title: id,
  rawInput: null,
  locations: [],
  content: [],
});
const say = (id: string): SessionItem => ({ type: "agentMessage", id, turnId: "t", status: "completed", text: id });

describe("groupTimeline", () => {
  it("连续两个及以上的工具合成一组，单个工具保持原样", () => {
    const items = groupTimeline([say("m1"), tool("a", "read"), tool("b", "search"), say("m2"), tool("c", "execute")]);
    expect(items.map((item) => item.type)).toEqual(["agentMessage", "tool-group", "agentMessage", "tool"]);
    expect(items[1]).toMatchObject({ id: "group:a", tools: [{ id: "a" }, { id: "b" }] });
  });

  it("审批卡打断分组", () => {
    const approval: SessionItem = {
      type: "approval",
      id: "ap",
      turnId: "t",
      parentItemId: "b",
      status: "pending",
      prompt: "run",
      options: ["allowOnce", "deny"],
    };
    const items = groupTimeline([tool("a", "read"), tool("b", "read"), approval, tool("c", "execute"), tool("d", "execute")]);
    expect(items.map((item) => item.type)).toEqual(["tool-group", "approval", "tool-group"]);
  });

  it("组的 id 在追加工具时保持不变", () => {
    const first = groupTimeline([tool("a", "read"), tool("b", "read")]);
    const second = groupTimeline([tool("a", "read"), tool("b", "read"), tool("c", "edit")]);
    expect(first[0]?.id).toBe(second[0]?.id);
  });
});

describe("summarizeTools", () => {
  it("按首次出现的顺序计数，等待和运行中都算进行中", () => {
    const summary = summarizeTools([
      tool("a", "read"),
      tool("b", "search"),
      tool("c", "read", "failed"),
      tool("d", "execute", "running"),
      tool("e", "execute", "pending"),
    ]);
    expect(summary).toEqual({ label: "read ×2 · search · execute ×2", total: 5, running: 2, failed: 1 });
  });
});
