import { decodeEvent, type SessionEvent } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { deriveRowStatus, rowFacts } from "../lib/row-status";
import { FIXTURE_NAMES, fixture } from "../lib/mock/fixtures";
import { snapshotOf } from "../lib/mock/mock-daemon";
import { activeAt, contextOf, currentPeer, emptySlice, hasBackgroundWork, prependHistory, receiveLive, reduceSession, sliceFromSnapshot, type SessionSlice } from "./session-reducer";

// 与协议客户端一致：先解码校验，再交给 reducer。
const decoded = (name: string) => fixture(name).map((event) => decodeEvent(event) as SessionEvent);
const fold = (events: readonly SessionEvent[]) => events.reduce(reduceSession, emptySlice(events[0]!.sessionId));
// 快照里没有逐帧用量，唤醒轮只比较来源插件。
const view = ({
  items, pendingRequests, activeTurnId, runStarted, usage, lastTurn, session, pluginTurns, runPeers, placeChanges,
}: SessionSlice) => ({
  items,
  pluginTurns: Object.fromEntries(Object.entries(pluginTurns).map(([id, wake]) => [id, wake.pluginId])),
  runPeers,
  placeChanges,
  pendingRequests,
  activeTurnId,
  runStarted,
  usage,
  lastTurn: lastTurn && { status: lastTurn.status, error: lastTurn.error },
  session,
});

describe("reduceSession", () => {
  it("往前翻页保留关联条目和并发更新，不把旧内容盖在新审批上", () => {
    const note = (id: string, text = id) => ({ type: "notice", status: "completed", id, text } as const);
    const frame = { type: "Snapshot", sessionId: "s", cursor: 20, entities: [] } as const;
    const first = sliceFromSnapshot({ ...frame, entities: [], before: "last", items: [note("last")],
      outsideItems: [note("old")], truncatedItems: ["old"] });
    expect(first.truncatedItems).toEqual(["old"]);
    const newer = reduceSession(first, { type: "ItemUpdated", sessionId: "s", seq: 21, item: note("old", "updated") });
    const past = prependHistory(newer, { ...frame, entities: [], items: [note("old"), note("middle")], outsideItems: [note("parent")] });
    expect(past.items.map(i => i.id)).toEqual(["parent", "old", "middle", "last"]);
    expect(past.items[past.index.old!]).toEqual(note("old", "updated"));
    expect(past.truncatedItems).toEqual([]);
    expect(past.before).toBeUndefined();
    expect(past.cursor).toBe(21);
  });

  it("上下文占用沿用同一 Run 上次的上报，换 Run 后没有新数据就不显示", () => {
    const at = { sessionId: "s", seq: 1 };
    const turn = (id: string, runId: string): SessionEvent =>
      ({ type: "TurnStarted", ...at, turn: { type: "Turn", id, runId, text: "", config: {}, status: "running" } });
    const usage = (runId: string, extra = {}): SessionEvent => ({ type: "UsageUpdated", ...at, runId, inputTokens: 1, outputTokens: 1, ...extra });
    const first = fold([turn("t1", "run1"), usage("run1", { contextUsedTokens: 50, contextLimitTokens: 200, context: [{ name: "Messages", tokens: 50 }] }), usage("run1", { contextUsedTokens: 80 }), usage("run1")]);
    expect(contextOf(first)).toEqual({ used: 80, limit: 200 });
    expect(first.usage?.context).toBeUndefined();
    const moved = reduceSession(first, turn("t2", "run2"));
    expect(contextOf(moved)).toBeUndefined();
    expect(contextOf(reduceSession(moved, usage("run2")))).toBeUndefined();
  });

  it("换了原生会话后清掉之前的用量，换进程沿用同一原生会话时保留", () => {
    const at = { sessionId: "s", seq: 1 };
    const run = (id: string, nativeSessionId: string): SessionEvent =>
      ({ type: "RunStarted", ...at, run: { type: "Run", id, sessionId: "s", runtimeId: "r", nativeSessionId, status: "running" } });
    const used = fold([run("run1", "n1"), { type: "UsageUpdated", ...at, runId: "run1", inputTokens: 1, outputTokens: 1, costUsd: 2, contextUsedTokens: 90, contextLimitTokens: 100 }]);
    expect(contextOf(used)).toEqual({ used: 90, limit: 100 });
    expect(reduceSession(used, run("run2", "n1")).usage).toMatchObject({ costUsd: 2 });
    expect(reduceSession(used, run("run2", "n2")).usage).toBeUndefined();
  });

  it("增量在原条目上拼接，更新整条替换，每个条目只占一个位置", () => {
    const events = decoded("streaming");
    const partial = fold(events.slice(0, 10));
    expect(partial.items.map((item) => item.id)).toEqual(["u1", "r1", "m1"]);
    expect(partial.items[2]).toMatchObject({ status: "running", text: "Tenon 管理跨设备会话。" });
    expect(partial.activeTurnId).toBe("turn-streaming");

    const done = fold(events);
    expect(done.items.map((item) => item.type)).toEqual(["userMessage", "reasoning", "agentMessage"]);
    expect(done.items[2]).toMatchObject({ status: "completed", text: "Tenon 管理跨设备会话。" });
    expect(done.activeTurnId).toBeUndefined();
    expect(done.lastTurn).toMatchObject({ status: "completed", seq: 13 });
    expect(done.usage).toMatchObject({ inputTokens: 120, outputTokens: 18 });
  });

  it("改名后的快照按最后一次 TurnEnded 判断已读，旧 daemon 沿用 cursor", () => {
    const events = decoded("streaming").slice(0, 13);
    const session = fold(events).session!;
    const snapshot = snapshotOf(session.id, [...events, { type: "SessionUpdated", sessionId: session.id,
      seq: 14, session: { ...session, title: "renamed" } }]);
    expect(sliceFromSnapshot(snapshot).lastTurn?.seq).toBe(14);
    const restored = sliceFromSnapshot({ ...snapshot, lastTurnEndedSeq: 13 });
    expect(restored.cursor).toBe(14);
    expect(rowFacts(restored, 13).unread).toBe(false);
    expect(rowFacts(restored, 12).unread).toBe(true);
  });

  it("快照恢复原生后台工作，完整 SessionUpdated 清除", () => {
    const events = decoded("streaming").slice(0, 13);
    const session = fold(events).session!;
    const update = { type: "SessionUpdated", sessionId: session.id, seq: 14, session: { ...session, background: true } } as const;
    const restored = sliceFromSnapshot(snapshotOf(session.id, [...events, update]));
    expect(deriveRowStatus(rowFacts(restored, 0))).toBe("background");
    expect(hasBackgroundWork(reduceSession(restored, { ...update, seq: 15, session }))).toBe(false);
  });

  it("只记实时看到的轮次开始时间，从快照恢复时同一轮沿用", () => {
    const events = decoded("streaming").slice(0, 5);
    expect(fold(events).turnStartedAt).toBeUndefined();
    const live = events.reduce((slice, event) => receiveLive(slice, event, 1000 + event.seq), emptySlice(events[0]!.sessionId));
    const started = events.find((event) => event.type === "TurnStarted")!;
    expect(live.turnStartedAt).toBe(1000 + started.seq);
    const snapshot = snapshotOf(events[0]!.sessionId, events);
    expect(sliceFromSnapshot(snapshot).turnStartedAt).toBeUndefined();
    expect(sliceFromSnapshot(snapshot, live).turnStartedAt).toBe(live.turnStartedAt);
    expect(sliceFromSnapshot(snapshot, { ...live, activeTurnId: "other" }).turnStartedAt).toBeUndefined();
  });

  it("活动时间取会话记录和轮次起止里最近的，旧数据没有时间时用实时到达的时间", () => {
    // 样例带真实时间，去掉后就是旧数据。
    const events = decoded("streaming").map((event) => JSON.parse(JSON.stringify(event, (key, value: unknown) =>
      ["createdAt", "updatedAt", "startedAt", "endedAt"].includes(key) ? undefined : value)) as typeof event);
    expect(activeAt(fold(events))).toBe(0);
    const timed = events.map((event) => event.type === "TurnEnded" ? { ...event, endedAt: 700 } : event);
    expect(activeAt(fold(timed))).toBe(700);
    const live = events.reduce((slice, event) => receiveLive(slice, event, 1000 + event.seq), emptySlice(events[0]!.sessionId));
    expect(activeAt(live)).toBe(1000 + events.find((event) => event.type === "TurnEnded")!.seq);
    expect(activeAt(sliceFromSnapshot(snapshotOf(events[0]!.sessionId, events), live))).toBe(activeAt(live));
    expect(activeAt({ ...live, session: { ...live.session!, updatedAt: 9000 } })).toBe(9000);
  });

  it("待答的审批和提问计入 pendingRequests，回答或失效后移除", () => {
    const approval = decoded("approval");
    expect(fold(approval.slice(0, 6)).pendingRequests).toEqual(["a1"]);
    expect(fold(approval.slice(0, 7)).pendingRequests).toEqual([]);
    const interrupted = decoded("interrupted");
    expect(fold(interrupted.slice(0, 7)).pendingRequests).toEqual(["a1"]);
    expect(fold(interrupted.slice(0, 8)).pendingRequests).toEqual([]);
  });

  it("Run 失败的原因与刚写入的错误条目相同时不重复显示", () => {
    const slice = fold(decoded("interrupted"));
    expect(slice.items.filter((item) => item.type === "error")).toHaveLength(1);
    expect(slice.lastTurn).toMatchObject({ status: "failed", reason: "原生进程已退出。" });
  });

  it("Run 单独失败时补一条错误", () => {
    const base = fold(decoded("streaming").slice(0, 13));
    const slice = reduceSession(base, {
      type: "RunEnded",
      sessionId: "s-stream",
      seq: 14,
      runId: "run-streaming",
      status: "failed",
      reason: "Daemon interrupted",
    });
    expect(slice.items.at(-1)).toMatchObject({ type: "error", message: "Daemon interrupted" });
  });

  it("目标条目不存在或不在运行中时跳过增量", () => {
    const slice = fold(decoded("streaming"));
    const delta = { type: "ItemDelta", sessionId: "s-stream", seq: 20, field: "text", delta: "x" } as const;
    expect(reduceSession(slice, { ...delta, itemId: "missing" }).items).toBe(slice.items);
    expect(reduceSession(slice, { ...delta, itemId: "m1" }).items).toBe(slice.items);
  });

  it("只读子会话保留会话类型", () => {
    expect(fold(decoded("subagent-child")).session).toMatchObject({ kind: "subagent", readOnly: true });
  });

  it("委派卡片按回执原位更新，未结束时算作后台工作", () => {
    const events = decoded("delegation-parent");
    const running = fold(events.slice(0, 7));
    expect(hasBackgroundWork(running)).toBe(true);
    const done = fold(events);
    const cards = done.items.filter((item) => item.type === "delegation");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      status: "completed",
      delegation: { state: "completed", revision: 2, childSessionId: "s-worker" },
      receipt: { revision: 2, text: "构建命令是 `pnpm build`。" },
    });
    expect(hasBackgroundWork(done)).toBe(false);
    expect(fold(decoded("delegation-child")).session?.delegatedFrom).toEqual({ sessionId: "s-root", delegationId: "d1" });
  });

  it("交接后原对话不换 Agent，留下去向，之后还能接着聊", () => {
    const slice = fold(decoded("handoff"));
    expect(slice.session?.runtimeId).toBe("r1");
    expect(slice.items.map((item) => item.type)).toEqual(["userMessage", "agentMessage", "handoffTo", "userMessage", "agentMessage"]);
  });
});

describe("v4 会话状态", () => {
  it("无人值守随 SessionUpdated 折叠进会话，自动通过的审批保留来源", () => {
    const events = decoded("elicitation");
    // 只有通知、实体还没到时不改会话；SessionUpdated 到达后整体替换。
    expect(fold(events.slice(0, 7)).session?.unattended).toBeUndefined();
    expect(fold(events.slice(0, 8)).session?.unattended).toBe(true);
    const slice = fold(events);
    expect(slice.session?.unattended).toBe(false);
    expect(slice.items.find((item) => item.id === "grant")).toMatchObject({ decision: "allowOnce", decidedBy: "unattended" });
  });

  it("失败轮次带错误分类和恢复时间", () => {
    const slice = fold(decoded("quota-error"));
    expect(slice.lastTurn).toMatchObject({ status: "failed", error: { kind: "quota_exhausted", retryAt: 1800604800000 } });
    expect(slice.items.map((item) => item.type)).toEqual(["userMessage", "notice", "error"]);
  });
});

describe("插件", () => {
  it("插件唤醒的轮次按 turnId 记下插件，失败轮次带 plugin 分类", () => {
    const slice = fold(decoded("plugin-wake"));
    expect(slice.pluginTurns).toEqual({ wake: { pluginId: "super-agent", runId: "run2", base: { inputTokens: 0, outputTokens: 0 } } });
    expect(slice.session?.plugins).toEqual([{ pluginId: "super-agent" }]);
    expect(slice.lastTurn).toMatchObject({ status: "failed", error: { kind: "plugin" }, reason: "插件已退出" });
    // 普通轮次不记来源。
    expect(fold(decoded("approval")).pluginTurns).toEqual({});
  });

  it("唤醒轮的 token 是本轮前后同一 Run 累计用量之差，换 Run 后从 0 算起", () => {
    const at = (seq: number) => ({ sessionId: "s", seq });
    const turn = (id: string, runId: string, plugin?: string): SessionEvent => ({
      type: "TurnStarted", ...at(0), turn: {
        type: "Turn", id, runId, text: "", config: {}, status: "running", ...(plugin ? { origin: { kind: "plugin" as const, pluginId: plugin } } : {}),
      },
    });
    const usage = (runId: string, inputTokens: number, outputTokens: number): SessionEvent =>
      ({ type: "UsageUpdated", ...at(0), runId, inputTokens, outputTokens });
    const slice = fold([
      turn("t1", "run1"), usage("run1", 1000, 100),
      turn("w1", "run1", "super-agent"), usage("run1", 1500, 130), usage("run1", 1800, 160),
      turn("t2", "run1"), usage("run1", 2500, 200),
      turn("w2", "run2", "super-agent"), usage("run2", 300, 20),
    ]);
    expect(slice.pluginTurns.w1?.tokens).toEqual({ inputTokens: 800, outputTokens: 60 });
    expect(slice.pluginTurns.w2?.tokens).toEqual({ inputTokens: 300, outputTokens: 20 });
    expect(slice.pluginTurns.t1).toBeUndefined();
  });

  it("审批的判断中标记和上级批准记录随条目更新", () => {
    const events = decoded("agent-approval");
    expect(fold(events.slice(0, 7)).items.find((item) => item.id === "a1")).toMatchObject({ status: "pending", reviewingSession: "root" });
    const done = fold(events.slice(0, 8)).items.find((item) => item.id === "a1");
    expect(done).toMatchObject({ decidedBy: "agent", decidedByAgent: { sessionId: "root", reason: "Reading the test configuration is in scope." } });
    expect(done).not.toHaveProperty("reviewingSession");
  });
});

describe("远端 Run", () => {
  it("远端会话记下每个 Run 所在的 peer，第一轮在其他电脑上时标出", () => {
    const slice = fold(decoded("remote-session"));
    const peer = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
    expect(slice.session?.remote).toEqual({ peerId: peer });
    expect(slice.runPeers).toEqual({ "run-b": { peerId: peer, runtimeId: slice.session!.runtimeId } });
    expect(currentPeer(slice)).toBe(peer);
    expect(slice.placeChanges).toEqual({ t: peer });
  });

  it("SessionUpdated 整体替换会话：回到本机后清除 remote，Run 的 peer 仍留作历史", () => {
    const events = decoded("remote-session");
    const { remote: _, ...local } = (events[0] as Extract<SessionEvent, { type: "SessionCreated" }>).session;
    const slice = fold([...events, { type: "SessionUpdated", sessionId: "s-remote", seq: 99, session: local }]);
    expect(slice.session).toEqual(local);
    expect(currentPeer(slice)).toBeUndefined();
    expect(Object.keys(slice.runPeers)).toEqual(["run-b"]);
  });

  it("交接换机器时标出新的一段，回到本机记 null；本机会话不标", () => {
    const run = (id: string, peerId?: string): SessionEvent => ({
      type: "RunStarted", sessionId: "s", seq: 0,
      run: { type: "Run", id, sessionId: "s", runtimeId: "r", nativeSessionId: id, status: "running", ...(peerId ? { peerId } : {}) },
    });
    const turn = (id: string, runId: string): SessionEvent => ({
      type: "TurnStarted", sessionId: "s", seq: 0, turn: { type: "Turn", id, runId, text: "", config: {}, status: "running" },
    });
    const slice = fold([
      run("a"), turn("t1", "a"), run("b", "mbp"), turn("t2", "b"), run("c", "mbp"), turn("t3", "c"), run("d"), turn("t4", "d"),
    ]);
    expect(slice.placeChanges).toEqual({ t2: "mbp", t4: null });
    const failed = (id: string): SessionEvent => ({ type: "TurnEnded", sessionId: "s", seq: 0, turnId: id, status: "failed" });
    const ended = fold([run("b", "mbp"), turn("t2", "b"), failed("t2"), run("d"), turn("t4", "d"), failed("t4")]);
    expect(ended.turnEnds).toEqual({ t2: { status: "failed", remote: { peerId: "mbp", runtimeId: "r" } }, t4: { status: "failed" } });
    expect(currentPeer(slice)).toBeUndefined();
    expect(fold(decoded("streaming")).placeChanges).toEqual({});
  });
});

describe("sliceFromSnapshot", () => {
  it.each(FIXTURE_NAMES)("%s：任意水位的快照与逐条折叠的结果一致", (name) => {
    const events = decoded(name);
    for (let cursor = 1; cursor <= events.length; cursor++) {
      const log = events.slice(0, cursor);
      const restored = sliceFromSnapshot(snapshotOf(log[0]!.sessionId, log));
      expect(view(restored)).toEqual(view(fold(log)));
      expect(restored.cursor).toBe(cursor);
    }
  });
});
