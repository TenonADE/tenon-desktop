import { describe, expect, it } from "vitest";
import type { TimelineEntry, ToolEntry } from "../state/session-reducer";
import { groupTimeline, summarizeTools } from "./group-timeline";

const tool = (id: string, name: string, status: ToolEntry["status"] = "success"): ToolEntry => ({
  kind: "tool",
  key: `tool:${id}`,
  toolCallId: id,
  name,
  status,
});
const say = (id: string): TimelineEntry => ({ kind: "message", key: id, role: "assistant", text: id, streaming: false });

describe("groupTimeline", () => {
  it("连续两个及以上的工具合成一组，单个工具保持原样", () => {
    const items = groupTimeline([say("m1"), tool("a", "Read"), tool("b", "Grep"), say("m2"), tool("c", "Bash")]);
    expect(items.map((item) => item.kind)).toEqual(["message", "tool-group", "message", "tool"]);
    expect(items[1]).toMatchObject({ key: "group:tool:a", tools: [{ toolCallId: "a" }, { toolCallId: "b" }] });
  });

  it("审批卡打断分组", () => {
    const approval: TimelineEntry = { kind: "approval", key: "ap", approvalId: "ap", prompt: "run" };
    const items = groupTimeline([tool("a", "Read"), tool("b", "Read"), approval, tool("c", "Bash"), tool("d", "Bash")]);
    expect(items.map((item) => item.kind)).toEqual(["tool-group", "approval", "tool-group"]);
  });

  it("组的 key 在追加工具时保持不变", () => {
    const first = groupTimeline([tool("a", "Read"), tool("b", "Read")]);
    const second = groupTimeline([tool("a", "Read"), tool("b", "Read"), tool("c", "Edit")]);
    expect(first[0]?.key).toBe(second[0]?.key);
  });
});

describe("summarizeTools", () => {
  it("按首次出现的顺序计数，并统计运行中和失败", () => {
    const summary = summarizeTools([
      tool("a", "Read"),
      tool("b", "Grep"),
      tool("c", "Read", "failed"),
      tool("d", "Bash", "running"),
    ]);
    expect(summary).toEqual({ label: "Read ×2 · Grep · Bash", total: 4, running: 1, failed: 1 });
  });
});
