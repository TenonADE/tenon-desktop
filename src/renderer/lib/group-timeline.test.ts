import type { DelegationItem, SessionItem, ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { cardRowId, cardStarts, groupTimeline, sameRow, sentAt, throughPoint, wakeOf } from "./group-timeline";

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

it("同轮的连续正文共用一张卡片的宽度，复制和分叉仍取最后一条", () => {
  const items = [say("a"), say("b"), say("c", "t2")];
  const rows = groupTimeline(items);
  expect(rows).toMatchObject([
    { type: "reply", id: "a", messages: [{ id: "a" }, { id: "b" }] },
    { type: "turnEnd", reply: { id: "b" } },
    { type: "reply", id: "c", messages: [{ id: "c" }] },
    { type: "turnEnd", reply: { id: "c" } },
  ]);
  expect(sameRow(rows[0]!, groupTimeline(items)[0]!)).toBe(true);
  expect(sameRow(rows[0]!, groupTimeline([items[0]!, say("b", "t1", "补充")])[0]!)).toBe(false);
});

it("只给旧记录的第一条消息补开轮时间，插话用自己的发送时间", () => {
  const first = { type: "userMessage", id: "u1", turnId: "t1", status: "completed", text: "开头" } as const;
  const second = { ...first, id: "u2" };
  const entries = [first, say("m"), second];
  const times = { t1: { startedAt: 2000 } };
  expect(sentAt(first, entries, times)).toBe(2000);
  expect(sentAt(second, entries, times)).toBeUndefined();
  expect(sentAt({ ...second, startedAt: 3100 }, entries, times)).toBe(3100);
});

it("子 Agent 完成后各自占一行，保留结果、顺序和回复末行", () => {
  const done = (id: string, turnId = "t1") => ({
    type: "subagent" as const, id, turnId, childSessionId: id, status: "completed" as const,
    task: "", result: "完成 " + id, reason: "Original subtask text unavailable in native history",
  });
  const batch = Array.from({ length: 7 }, (_, at) => done(String(at)));
  const rows = groupTimeline([say("reply"), ...batch]);
  expect(rows.map(row => row.type)).toEqual(["reply", ...batch.map(() => "subagent"), "turnEnd"]);
  expect(rows.slice(1, -1)).toEqual(batch);
  expect(sameRow(rows[1]!, groupTimeline(batch)[0]!)).toBe(true);
  expect(sameRow(rows[1]!, groupTimeline(batch.slice(1))[0]!)).toBe(false);
  const running = { ...done("r"), status: "running" as const, task: "还在执行" };
  const failed = { ...done("f"), status: "failed" as const, reason: "任务失败" };
  expect(types([done("a"), running, done("b"), failed, done("c"), done("d", "t2")]))
    .toEqual(["subagent", "subagent", "subagent", "subagent", "subagent", "subagent"]);
});

describe("委派卡片", () => {
  const card = (id: string, turnId = "t1"): DelegationItem => ({
    type: "delegation", id, turnId, status: "running", task: id, notification: "after_turn",
    delegation: {
      type: "Delegation", id: `d-${id}`, rootSessionId: "s", parentSessionId: "s", depth: 1,
      deviceId: "dev", runtimeId: "r", projectId: "p", state: "running", revision: 0,
    },
  });
  const delegate = (id: string, extra: Partial<ToolItem> = {}) => tool(`call-${id}`, {
    title: "tenon / delegate", kind: "other", rawInput: { delegationId: `d-${id}` }, ...extra,
  });

  it("同一对话按委派 ID 去重，卡片前后的调用都不进入步骤", () => {
    const read = tool("read");
    for (const title of ["tenon / delegate", "mcp__tenon__delegate", "tenon__delegate"]) {
      expect(groupTimeline([read, delegate("a", { title }), card("a", "t2")])).toMatchObject([
        { type: "steps", steps: [read] }, { type: "delegations" },
      ]);
    }
    expect(types([card("a"), delegate("a", { status: "running" })])).toEqual(["delegations"]);
  });

  it("失败、找不到卡片、没有委派 ID 和其他 MCP 工具的调用照常显示", () => {
    const kept = [delegate("a", { status: "failed" }), delegate("b"), delegate("c", { rawInput: {} }),
      delegate("other", { title: "mcp__other__delegate", rawInput: { delegationId: "d-a" } })];
    expect(groupTimeline([...kept, card("a")])).toMatchObject([{ type: "steps", steps: kept }, { type: "delegations" }]);
  });

  it("同轮相邻的合组，按组内条目定位，追加和更新回执会刷新行", () => {
    const a = card("a"), b = card("b");
    const items = [a, delegate("b"), b, card("c", "t2")];
    const rows = groupTimeline(items);
    expect(rows).toMatchObject([{ id: "a", cards: [a, b] }, { id: "c" }]);
    expect(cardStarts(rows, "s")).toEqual([true, true]);
    expect(cardRowId(rows, "b")).toBe("a");
    expect(sameRow(rows[0]!, groupTimeline(items)[0]!)).toBe(true);
    expect(sameRow(rows[0]!, groupTimeline([a])[0]!)).toBe(false);
    expect(sameRow(rows[0]!, groupTimeline([a, { ...b, status: "completed" }])[0]!)).toBe(false);
    expect(types([a, say("m"), b, tool("read"), card("d")], "t1")).toEqual(["delegations", "reply", "delegations", "steps", "delegations"]);
  });
});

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

  it("有回答卡片的提问不再列出工具，MCP 表单所在的工具照常列出", () => {
    const question = { type: "question", id: "q", turnId: "t1", parentItemId: "b", status: "answered", prompt: "?", options: [], multiSelect: false, allowFreeText: true, secret: false } as SessionItem;
    expect(groupTimeline([tool("a"), tool("b"), question, tool("c")], "t1")).toMatchObject([{ steps: [{ id: "a" }] }, { id: "q" }, { steps: [{ id: "c" }] }]);
    expect(types([tool("b"), question], "t1")).toEqual(["question"]);
    const form = { ...question, elicitation: { type: "form", serverName: "s", fields: {} } } as unknown as SessionItem;
    expect(types([tool("b"), form], "t1")).toEqual(["steps", "question"]);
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
  expect(rows.map(({ id }) => id)).toEqual(["m1", "end:t1", "m2", "end:t2", "u3", "u4"]);
  expect(cardStarts(rows, "main")).toEqual([true, false, true, false, true, true]);
});

describe("一轮结束", () => {
  const failed = (message: string, extra: object = {}): SessionItem => ({ type: "error", id: "e", turnId: "t1", status: "failed", message, retryable: true, ...extra });

  it("改动卡和末行排在最后，话题提议之后；进行中不出现", () => {
    const proposal = { type: "topicProposal", id: "p", turnId: "t1", status: "completed", topics: [{ id: "a", title: "a", message: "a", toDecide: "a" }] } as SessionItem;
    const items = [user("u1", "t1"), edit("a"), say("m"), proposal];
    expect(types(items, "t1")).toEqual(["userMessage", "steps", "reply", "topicProposal"]);
    const rows = groupTimeline(items);
    expect(rows.map((row) => row.type)).toEqual(["userMessage", "steps", "reply", "topicProposal", "changes", "turnEnd"]);
    expect(rows.slice(-2)).toMatchObject([{ id: "changes:t1", edits: [{ id: "a" }] }, { id: "end:t1", reply: { id: "m" } }]);
  });

  it("失败的编辑不算改动，没有回复又正常结束时不写末行", () => {
    expect(types([edit("b", { status: "failed" })])).toEqual(["steps"]);
  });

  it("每轮一条末行，复制的是最后一条回复", () => {
    const rows = groupTimeline([user("u1", "t1"), say("m1"), tool("a"), say("m2"), user("u2", "t2"), say("m3", "t2")]);
    expect(rows.flatMap((row) => (row.type === "turnEnd" ? [[row.turnId, row.reply?.id]] : []))).toEqual([["t1", "m2"], ["t2", "m3"]]);
  });

  it("失败原因只在末行写一次，不同的错误照常显示", () => {
    const ends = { t1: { status: "failed", reason: "断了" } } as const;
    expect(groupTimeline([say("m"), failed("断了")], undefined, ends).map((row) => row.type)).toEqual(["reply", "turnEnd"]);
    expect(groupTimeline([say("m"), failed("别的")], undefined, ends).map((row) => row.type)).toEqual(["reply", "error", "turnEnd"]);
    // 没有给原因时用错误条目的。
    expect(groupTimeline([user("u1", "t1"), failed("断了")], undefined, { t1: { status: "failed" } }).at(-1)).toMatchObject({ type: "turnEnd", end: { reason: "断了" } });
  });

  it("较早一轮的中断在历史里也看得出，正常结束的不标", () => {
    const rows = groupTimeline([user("u1", "t1"), user("u2", "t2"), say("m", "t2")], undefined, { t1: { status: "cancelled" }, t2: { status: "completed" } });
    expect(rows.map(({ id }) => id)).toEqual(["u1", "end:t1", "u2", "m", "end:t2"]);
    expect(rows[1]).toMatchObject({ end: { status: "cancelled" } });
    expect(rows[4]).not.toHaveProperty("end");
  });

  it("后面跟着的整理上下文仍在末行之前，话题交回的结论在末行之后", () => {
    const refresh = { type: "contextRefresh", id: "c", status: "completed", trigger: "manual", sections: [], estimatedTokens: 1 } as unknown as SessionItem;
    const topic = { type: "topicResult", id: "r", status: "completed", mainSessionId: "main", topicSessionId: "topic", revision: 1, conclusion: "定了", recordPath: "a" } as SessionItem;
    expect(groupTimeline([say("m"), refresh, topic, say("m2", "t2")]).map(({ id }) => id)).toEqual(["m", "c", "end:t1", "r", "m2", "end:t2"]);
  });
});

describe("分卡", () => {
  const starts = (items: SessionItem[]) => cardStarts(groupTimeline(items), "main");
  const topic: SessionItem = { type: "topicResult", id: "r", status: "completed", mainSessionId: "main", topicSessionId: "topic", revision: 1, conclusion: "定了", recordPath: "topics/a" };

  it("一轮里的内容在一张卡，没有用户消息的新一轮另起一张", () => {
    expect(starts([say("m1"), tool("a"), say("m2"), say("m3", "t2"), tool("b", { turnId: "t2" })])).toEqual([true, false, false, false, true, false, false]);
  });

  it("话题交回主对话单独一张，在话题里跟着那一轮", () => {
    expect(starts([say("m1"), topic, say("m2", "t2")])).toEqual([true, false, true, true, false]);
    expect(starts([say("m1"), { ...topic, turnId: "t1" }, say("m2")])).toEqual([true, true, true, false]);
    expect(starts([say("m1"), { ...topic, topicSessionId: "main" }])).toEqual([true, false, false]);
  });
});

it("插件唤醒的消息单独一张，之后插进这一轮的话仍是用户说的", () => {
  const items = [say("m1"), user("w", "t2"), say("m2", "t2"), user("u", "t2"), say("m3", "t2")];
  const wakes = (item: { id: string; turnId?: string }) => wakeOf(items, { t2: "plugin" }, item);
  expect(items.map((item) => wakes(item))).toEqual([undefined, "plugin", undefined, undefined, undefined]);
  const rows = groupTimeline(items);
  expect(rows.map(({ id }) => id)).toEqual(["m1", "end:t1", "w", "m2", "u", "m3", "end:t2"]);
  expect(cardStarts(rows, "main", (row) => row.type === "userMessage" && !!wakes(row))).toEqual([true, false, true, true, false, false, false]);
});

describe("判断一行有没有变", () => {
  it("内容相同的重新整理结果视为没变", () => {
    const items = [user("u1", "t1"), tool("a"), edit("b"), say("m")];
    const before = groupTimeline(items);
    const after = groupTimeline([...items]);
    expect(before.every((row, at) => sameRow(row, after[at]!))).toBe(true);
  });

  it("步骤更新、追加，或一轮的结果不同时视为变了", () => {
    const a = tool("a", { status: "running" });
    const [row] = groupTimeline([a], "t1");
    expect(sameRow(row!, groupTimeline([{ ...a, status: "completed" }], "t1")[0]!)).toBe(false);
    expect(sameRow(row!, groupTimeline([a, tool("b")], "t1")[0]!)).toBe(false);
    const ended = (status: "completed" | "cancelled") => groupTimeline([say("m")], undefined, { t1: { status } }).at(-1)!;
    expect(sameRow(ended("completed"), ended("cancelled"))).toBe(false);
  });
});

describe("分叉处之前的内容", () => {
  const items = [user("u1", "t1"), say("m1"), user("u2", "t2"), say("m2", "t2"), say("m3", "t2")];
  const ids = (at: Parameters<typeof throughPoint>[1]) => throughPoint(items, at).map(({ id }) => id);
  it("按条目取到那一条，按轮次取到那一轮的最后一条", () => {
    expect(ids({ kind: "item", id: "m2" })).toEqual(["u1", "m1", "u2", "m2"]);
    expect(ids({ kind: "turn", id: "t1" })).toEqual(["u1", "m1"]);
  });
  it("找不到分叉处时为空", () => expect(ids({ kind: "item", id: "gone" })).toEqual([]));
});

it("每件产物仅最高版本的最后一张卡片预览，成功发布去重，失败和没有卡片的调用保留", () => {
  const artifact = { type: "artifact", id: "a1", turnId: "t1", parentItemId: "pub", status: "completed", artifactId: "a",
    version: 1, action: "created", title: "首页", kind: "html", entry: "index.html", fileCount: 1, totalBytes: 1 } as const;
  const title = "mcp__tenon__publish_artifact";
  const rows = groupTimeline([tool("pub", { title }), artifact, tool("failed", { title, status: "failed" }),
    tool("other", { title }), { ...artifact, id: "a2", version: 2 }, { ...artifact, id: "b", artifactId: "b" },
    { ...artifact, id: "a3", version: 2 }, { ...artifact, id: "remote", deviceId: "B" }, tool("anonymous", { title: "tenon / publish_artifact", turnId: "t2" }),
    { ...artifact, id: "old", turnId: "t2", parentItemId: undefined }]);
  expect(rows.filter(r => r.type === "artifact").map(r => [r.id, r.preview])).toEqual([
    ["a1", false], ["a2", false], ["b", true], ["a3", true], ["remote", true], ["old", false],
  ]);
  expect(rows.flatMap(r => r.type === "steps" ? r.steps.map(step => step.id) : [])).toEqual(["failed", "other"]);
});
