import type { SessionItem, ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { cardStarts, groupTimeline, sameRow } from "./group-timeline";

const tool = (id: string, extra: Partial<ToolItem> = {}): ToolItem => ({
  type: "tool", id, turnId: "t1", status: "completed", kind: "read", title: id, rawInput: null, locations: [], content: [], ...extra,
});
const edit = (id: string, extra: Partial<ToolItem> = {}) => tool(id, {
  kind: "edit", content: [{ type: "diff", path: id + ".ts", hunks: [], additions: 1, deletions: 0, truncated: false }], ...extra,
});
const think = (id: string): SessionItem => ({ type: "reasoning", id, turnId: "t1", status: "completed", text: id });
const say = (id: string, turnId = "t1", text = id): SessionItem => ({ type: "agentMessage", id, turnId, status: "completed", text });
const user = (id: string, turnId: string): SessionItem => ({ type: "userMessage", id, turnId, status: "completed", text: id });
const approval: SessionItem = {
  type: "approval", id: "ap", turnId: "t1", parentItemId: "b", status: "pending", prompt: "run", options: ["allowOnce", "deny"],
};
const types = (items: SessionItem[], active?: string) => groupTimeline(items, active).map((item) => item.type);

describe("步骤分组", () => {
  it("连续的思考和工具合成一行，单个步骤也是一行", () => {
    const rows = groupTimeline([say("m1"), think("r"), tool("a"), tool("b"), say("m2"), tool("c")], "t1");
    expect(rows.map((row) => row.type)).toEqual(["reply", "steps", "reply", "steps"]);
    expect(rows[1]).toMatchObject({ id: "steps:r", steps: [{ id: "r" }, { id: "a" }, { id: "b" }] });
  });

  it("审批打断步骤，还没有文字的回复不占行也不打断", () => {
    expect(types([tool("a"), tool("b"), approval, tool("c")], "t1")).toEqual(["steps", "approval", "steps"]);
    expect(types([tool("a"), say("m", "t1", ""), tool("b")], "t1")).toEqual(["steps"]);
  });

  it("追加步骤时行 ID 不变，展开状态才能保留", () => {
    const [first] = groupTimeline([tool("a")], "t1");
    const [second] = groupTimeline([tool("a"), tool("b")], "t1");
    expect(first!.id).toBe(second!.id);
  });
});

it("只回答提问卡的消息不占行，另写了话或带附件的照常显示", () => {
  const answer = (id: string, turnId: string, extra: object) => ({ ...user(id, turnId), ...extra }) as SessionItem;
  const rows = groupTimeline([
    say("m1"), answer("u2", "t2", { answersTo: { itemId: "q" } }), say("m2", "t2"),
    answer("u3", "t3", { answersTo: { itemId: "q", text: "另外" } }),
    answer("u4", "t4", { answersTo: { itemId: "q" }, attachments: [{ id: "f", name: "a.txt", size: 1 }] }),
  ]);
  expect(rows.map(({ id }) => id)).toEqual(["m1", "m2", "u3", "u4"]);
  expect(rows[0]).toMatchObject({ end: "turn" });
});

describe("一轮结束", () => {
  it("改动卡接在最后一条回复后面，进行中不出现", () => {
    const items = [user("u1", "t1"), edit("a"), say("m")];
    expect(groupTimeline(items, "t1").at(-1)).toMatchObject({ type: "reply", edits: [] });
    expect(groupTimeline(items).at(-1)).toMatchObject({ type: "reply", end: "latest", edits: [{ id: "a" }] });
  });

  it("最后不是回复时改动卡单独占一行；失败的编辑不算", () => {
    expect(groupTimeline([say("m"), edit("a"), edit("b", { status: "failed" })]).at(-1))
      .toMatchObject({ type: "changes", id: "changes:t1", edits: [{ id: "a" }] });
    expect(types([edit("b", { status: "failed" })])).toEqual(["steps"]);
  });

  it("每轮只有最后一条回复带操作行，最后一轮的常驻", () => {
    const rows = groupTimeline([user("u1", "t1"), say("m1"), tool("a"), say("m2"), user("u2", "t2"), say("m3", "t2")]);
    expect(rows.flatMap((row) => (row.type === "reply" ? [[row.id, row.end]] : [])))
      .toEqual([["m1", undefined], ["m2", "turn"], ["m3", "latest"]]);
  });
});

describe("分卡", () => {
  const starts = (items: SessionItem[]) => cardStarts(groupTimeline(items), "main");
  const topic: SessionItem = { type: "topicResult", id: "r", status: "completed", mainSessionId: "main", topicSessionId: "topic", revision: 1, conclusion: "定了", recordPath: "topics/a" };

  it("一轮里的内容在一张卡，没有用户消息的新一轮另起一张", () => {
    expect(starts([say("m1"), tool("a"), say("m2"), say("m3", "t2"), tool("b", { turnId: "t2" })])).toEqual([true, false, false, true, false]);
  });

  it("话题交回主对话单独一张，在话题里跟着那一轮", () => {
    expect(starts([say("m1"), topic, say("m2", "t2")])).toEqual([true, true, true]);
    expect(starts([say("m1"), { ...topic, turnId: "t1" }, say("m2")])).toEqual([true, true, true]);
    expect(starts([say("m1"), { ...topic, topicSessionId: "main" }])).toEqual([true, false]);
  });
});

describe("判断一行有没有变", () => {
  it("内容相同的重新整理结果视为没变", () => {
    const items = [user("u1", "t1"), tool("a"), edit("b"), say("m")];
    const before = groupTimeline(items);
    const after = groupTimeline([...items]);
    expect(before.every((row, at) => sameRow(row, after[at]!))).toBe(true);
  });

  it("步骤更新、追加，或一轮结束时视为变了", () => {
    const a = tool("a", { status: "running" });
    const [row] = groupTimeline([a], "t1");
    expect(sameRow(row!, groupTimeline([{ ...a, status: "completed" }], "t1")[0]!)).toBe(false);
    expect(sameRow(row!, groupTimeline([a, tool("b")], "t1")[0]!)).toBe(false);
    const reply = say("m");
    expect(sameRow(groupTimeline([reply], "t1")[0]!, groupTimeline([reply])[0]!)).toBe(false);
  });
});
