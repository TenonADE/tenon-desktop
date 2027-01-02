// 发送、插话和排队：连一个可控的模拟 daemon，重点是断线、抢跑和重启时不丢字、不重发。
import type { Partner, Runtime, SendTurn, SteerTurn } from "@tenonade/protocol";
import { MAX_LINE_BYTES } from "../../shared/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toastError, toastManager } from "../components/ui/toast";
import { CHUNK } from "../lib/attachments";
import { MAX_TEXT } from "../lib/text";
import { attachFiles, attachInput, attachText, attachmentBlob, canAttach, removeAttachment, retryAttachment, saveAttachment } from "./attachments";
import { clientFor } from "./connections";
import type { Pick } from "../lib/question-batch";
import { commandError, itemsOf, MockDaemon, MockError, type CommandHandlers } from "../lib/mock/mock-daemon";
import { cancelHandoff, cardBlock, changeConfig, decideDelegation, editQueued, openSession, pickHandoff, resumeQueue, selectSession, sendCard, sendHandoff, sendInput, sendQueuedNow, skipQuestion, startClients, stopClients } from "./actions";
import { askKey, askStatus, useAskDrafts } from "./asks";
import { acceptSuggestion, watchSuggestion } from "./suggestions";
import { askedBatch, flushInputs, setAnswers, setInput, updateOutbox } from "./outbox";
import { requestKey, selectNeed, selectRowStatus, sessionConfig, updateHost, updateSlice, uploads, useApp } from "./store";

vi.mock("../components/ui/toast", () => ({ toastError: vi.fn<typeof toastError>(), toastManager: { add: vi.fn<typeof toastManager.add>() } }));

let daemon: MockDaemon;
vi.mock("../lib/mock/scenario", () => ({ createDemoHosts: () => [{ id: "local", name: "Local", daemon }] }));

const runtime = (id: string, steer: boolean): Runtime => ({
  type: "Runtime", id, deviceId: "d", harness: id, accountId: "a", models: [],
  capabilities: {
    resume: true, steer, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
    subSessions: false, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: false, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["auto"],
  },
});

const saved = new Map<string, string>();
let id: string;

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
}
const state = () => useApp.getState();
const slice = () => state().sessions[id]!;
const input = () => state().hosts.local.inputs[id];
const queue = () => state().hosts.local.outbox[id]?.items.map((item) => item.text) ?? [];
/** daemon 收下的用户消息，按顺序。 */
const said = () => itemsOf(daemon.sessions.get(id)!.log).flatMap((item) => (item.type === "userMessage" ? [item.text] : []));
const activeTurn = () => daemon.sessions.get(id)!.activeTurn?.id;
const finish = (status: "completed" | "failed" | "cancelled" = "completed") => daemon.endTurn(id, activeTurn()!, status);
const say = (text: string, queued = false) => {
  setInput(id, { text, mentions: [] });
  return sendInput(id, queued);
};
const reviewer: Partner = { id: "a", name: "审查", runtimeId: "r", config: { modelId: "m" } };
/** 说一句 @ 了 reviewer 的话。 */
const sayTo = (text: string) => {
  setInput(id, { text, mentions: [{ id: "a", title: "审查", partner: true }] });
  void sendInput(id);
};
const lastMessage = () => itemsOf(daemon.sessions.get(id)!.log).findLast((item) => item.type === "userMessage");
const connect = async () => {
  startClients(true);
  await until(() => state().sessions[id]?.session !== undefined);
};

async function setup(steer = true, commands?: CommandHandlers, steerReferences = true, questionBatches = true) {
  daemon = new MockDaemon({ commands, features: { steerReferences, questionBatches, questionSkipping: true, partners: true, sessionCollaboration: true, attachments: true, inputSuggestions: true, remoteProjects: true }, runtimes: [runtime("r", steer), runtime("b", steer)] });
  id = daemon.createSession("p", "r").id;
  daemon.startRun(id);
  await connect();
  void say("第一句");
  await until(() => slice().activeTurnId !== undefined);
}

beforeEach(() => {
  saved.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
});
afterEach(() => { stopClients(); vi.unstubAllGlobals(); });

describe("进行中说话", () => {
  it("基础中继切走会话后仍收到当前轮结束，队列里的文字只发一次", async () => {
    await setup(false);
    updateHost("local", { relayTier: "ordinary" });
    selectSession(id);
    await say("下一条", true);
    expect(queue()).toEqual(["下一条"]);
    selectSession(null);
    finish();
    await until(() => said().length === 2);
    expect(said()).toEqual(["第一句", "下一条"]);
    await until(() => queue().length === 0);
  });

  it("能插话时进当前这一轮，⌘回车排到之后", async () => {
    await setup();
    const turn = activeTurn();
    void say("插一句");
    void say("之后再做", true);
    await until(() => said().length === 2);
    expect(said()).toEqual(["第一句", "插一句"]);
    expect(activeTurn()).toBe(turn);
    await until(() => queue().length === 1);
    expect(queue()).toEqual(["之后再做"]);
    finish();
    await until(() => said().length === 3);
    expect(said()[2]).toBe("之后再做");
    expect(activeTurn()).not.toBe(turn);
    await until(() => queue().length === 0);
  });

  it("不能插话时排队，一轮发一条", async () => {
    await setup(false);
    void say("二");
    void say("三");
    expect(queue()).toEqual(["二", "三"]);
    finish();
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    expect(queue()).toEqual(["三"]);
    finish();
    await until(() => said().length === 3);
    expect(said()).toEqual(["第一句", "二", "三"]);
  });

  it("带引用的话直接插进当前这一轮，两种引用都带上", async () => {
    await setup();
    const turnId = activeTurn();
    const peerId = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    setInput(id, { text: "参考 @旧任务 @远", mentions: [{ id: other, title: "旧任务" }, { id: "far", title: "远", peerId }] });
    void sendInput(id);
    await until(() => said().length === 2);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({
      type: "userMessage", turnId, references: [other], referenceTitles: { [other]: "旧任务" },
      remoteReferences: [{ peerId, sessionId: "far", title: "远" }],
    });
  });

  it.each(["TurnBusy", "TargetOffline", "SessionNotFound"])("带引用的插话被拒收（%s）时排队，不说成送达不明", async code => {
    await setup(true, { SteerTurn: () => { throw commandError(code, "Refused"); } });
    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    setInput(id, { text: "参考 @旧任务", mentions: [{ id: other, title: "旧任务" }] });
    void sendInput(id);
    await until(() => !state().hosts.local.outbox[id]?.items[0]?.sent);
    expect(queue()).toEqual(["参考 @旧任务"]);
    expect(state().hosts.local.outbox[id]!.items[0]!.mentions).toEqual([{ id: other, title: "旧任务" }]);
  });

  it("@ 搭档随这句话发出；这一轮不能派活时排到下一轮，仍然带着，只发一次", async () => {
    const commands: CommandHandlers = {};
    await setup(true, commands);
    daemon.partners = [reviewer];
    sayTo("让 @审查 看看");
    await until(() => said().length === 2);
    expect(lastMessage()).toMatchObject({ turnId: activeTurn(), partners: [{ id: "a", name: "审查" }] });
    expect(lastMessage()).not.toHaveProperty("references");

    commands.SteerTurn = () => { throw commandError("TurnBusy", "This turn cannot delegate to partners"); };
    sayTo("再让 @审查 看一遍");
    await until(() => queue().length === 1 && !state().hosts.local.outbox[id]!.items[0]!.sent);
    expect(toastError).toHaveBeenLastCalledWith("没能插话，已改为排队", "这一轮结束后自动发送。");
    finish();
    await until(() => said().length === 3 && queue().length === 0);
    expect(said()).toEqual(["第一句", "让 @审查 看看", "再让 @审查 看一遍"]);
    expect(lastMessage()).toMatchObject({ turnId: activeTurn(), partners: [{ id: "a", name: "审查" }] });
  });

  it.each([
    ["搭档刚被删掉", () => commandError("NotFound", "Unknown partner"), "@ 的搭档已被删除，去掉后再发"],
    ["Agent 不支持", () => new MockError({ type: "UnsupportedCapability", runtimeId: "r", capability: "sessionMcp" }), "这个 Agent 不能委派给搭档，去掉 @ 再发"],
  ])("%s时说明原因，文字和 @ 都放回输入框并存进草稿", async (_, refuse, reason) => {
    const commands: CommandHandlers = {};
    await setup(true, commands);
    finish();
    await until(() => !slice().activeTurnId);
    commands.SendTurn = () => { throw refuse(); };
    sayTo("让 @审查 看看");
    const expected = { text: "让 @审查 看看", mentions: [{ id: "a", title: "审查", partner: true }] };
    await until(() => !!state().hosts.local.inputs[id]);
    expect(toastError).toHaveBeenLastCalledWith("发送失败", reason);
    expect(state().hosts.local.inputs[id]).toEqual(expected);
    expect(Object.values(JSON.parse(saved.get("tenon:inputs:local")!))).toContainEqual(expected);
    expect(said()).toEqual(["第一句"]);
  });

  it("对方不支持插话带引用时排队，引用照样带上", async () => {
    await setup(true, undefined, false);
    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    setInput(id, { text: "参考 @旧任务", mentions: [{ id: other, title: "旧任务" }] });
    void sendInput(id);
    expect(queue()).toEqual(["参考 @旧任务"]);
    finish();
    await until(() => said().length === 2);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ type: "userMessage", references: [other] });
  });

  it("引用其他电脑的任务时带上是哪台电脑，和本机的引用分开", async () => {
    await setup();
    finish();
    await until(() => !slice().activeTurnId);
    const peerId = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
    setInput(id, { text: "参考 @近 @远", mentions: [{ id: "near", title: "近" }, { id: "far", title: "远", peerId }] });
    void sendInput(id);
    await until(() => said().length === 2);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({
      type: "userMessage", references: ["near"], referenceTitles: { near: "近" },
      remoteReferences: [{ peerId, sessionId: "far", title: "远" }],
    });
  });

  it("排队的可以马上说，也可以放回输入框，不覆盖正在写的", async () => {
    await setup();
    void say("甲", true);
    void say("乙", true);
    const [first, second] = state().hosts.local.outbox[id]!.items;
    sendQueuedNow(id, second!.id);
    await until(() => said().length === 2);
    expect(said()[1]).toBe("乙");
    await until(() => queue().length === 1);
    setInput(id, { text: "写到一半", mentions: [] });
    editQueued(id, first!);
    expect(state().hosts.local.inputs[id]?.text).toBe("甲\n写到一半");
    expect(queue()).toEqual([]);
  });
});

describe("抢跑和断线", () => {
  it.each(["SteerUnconfirmed", "InternalError"])("插话送达不明时退回输入框，原轮结束也不自动重发 %s", async code => {
    await setup(true, { SteerTurn: () => { throw commandError(code, "Missing confirmation"); } });
    const file = await attach("note");
    void say("只说一次");
    setInput(id, { text: "继续写", mentions: [] });
    finish();
    await until(() => queue().length === 0);
    expect(said()).toEqual(["第一句"]);
    expect(state().hosts.local.inputs[id]).toEqual({ text: "只说一次\n继续写", mentions: [], attachments: [file] });
  });

  it("明确拒收的插话仍在原轮结束后交付一次", async () => {
    await setup(true, { SteerTurn: () => { throw commandError("SessionBusy", "Busy"); } });
    void say("之后说");
    await until(() => !state().hosts.local.outbox[id]?.items[0]?.sent);
    expect(queue()).toEqual(["之后说"]);
    finish();
    await until(() => said().length === 2);
    expect(said()).toEqual(["第一句", "之后说"]);
  });

  it("插话时这一轮刚好结束，转成新的一轮，不丢也不重复", async () => {
    await setup();
    finish();
    // 结束事件还没到，界面仍以为在进行中。
    expect(slice().activeTurnId).toBeDefined();
    void say("赶上尾巴");
    expect(state().hosts.local.outbox[id]?.items[0]?.sent?.type).toBe("SteerTurn");
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    expect(said()).toEqual(["第一句", "赶上尾巴"]);
    expect(queue()).toEqual([]);
  });

  it("插话时这一轮刚好被停止，留在队列里等用户决定", async () => {
    await setup();
    finish("cancelled");
    void say("赶上尾巴");
    await until(() => state().hosts.local.outbox[id]?.paused === true);
    expect(queue()).toEqual(["赶上尾巴"]);
    expect(said()).toEqual(["第一句"]);
  });

  it.each(["插话", "排队的下一轮", "直接发送"])("%s已被收下但回执丢了，重连后不会再发一遍", async (how) => {
    await setup(how === "插话");
    const attachment = await attach("one.txt");
    const client = clientFor("local");
    const request = client.request.bind(client);
    let dropped = false;
    vi.spyOn(client, "request").mockImplementation((command, requestId) => {
      const response = request(command, requestId);
      if ((command.type === "SendTurn" || command.type === "SteerTurn") && !dropped) {
        dropped = true;
        daemon.dropConnections();
      }
      return response;
    });
    if (how === "排队的下一轮") void say("只说一次");
    if (how !== "插话") {
      finish();
      if (how === "排队的下一轮") await until(() => activeTurn() !== undefined);
      else await until(() => slice().activeTurnId === undefined);
    }
    if (how !== "排队的下一轮") void say("只说一次");
    await until(() => state().hosts.local.connection.status === "reconnecting");
    expect(said()).toEqual(["第一句", "只说一次"]);
    await until(() => state().hosts.local.connection.status === "open" && queue().length === 0);
    await until(() => slice().activeTurnId !== undefined);
    expect(said()).toEqual(["第一句", "只说一次"]);
    expect(slice().sending).toBe(false);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ attachments: [attachment] });
    const attempts = daemon.received.filter((m) => m.type === "Request" &&
      (m.command.type === "SendTurn" || m.command.type === "SteerTurn") && m.command.attachments);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
  });

  it("失败后停住，用户说继续才接着发", async () => {
    await setup();
    void say("二", true);
    finish("failed");
    await until(() => state().hosts.local.outbox[id]?.paused === true);
    void say("先修一下");
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    finish();
    await until(() => slice().activeTurnId === undefined);
    expect(queue()).toEqual(["二"]);
    resumeQueue(id);
    await until(() => said().length === 3);
    expect(said()).toEqual(["第一句", "先修一下", "二"]);
  });

  it("还有事等用户确认时不自动发，处理完再发", async () => {
    await setup();
    daemon.append(id, {
      type: "ItemAdded",
      item: {
        type: "delegation", id: "card", status: "pending", task: "核对", notification: "none",
        delegation: {
          type: "Delegation", id: "d1", rootSessionId: id, parentSessionId: id, depth: 1, deviceId: "d", projectId: "p", runtimeId: "r",
          state: "queued", revision: 0,
          permissionRequest: { harness: "r", parentMode: "auto", requestedMode: "full-access" },
        },
      },
    });
    void say("二", true);
    finish();
    await until(() => slice().activeTurnId === undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(queue()).toEqual(["二"]);
    await decideDelegation(id, "d1", "deny");
    await until(() => said().length === 2);
    expect(queue()).toEqual([]);
  });

  it("直接发送被拒绝时退回输入框", async () => {
    await setup();
    finish();
    await until(() => slice().activeTurnId === undefined);
    const session = daemon.sessions.get(id)!;
    session.session = { ...session.session, readOnly: true };
    void say("发不出去");
    expect(state().hosts.local.inputs[id]).toBeUndefined();
    await until(() => state().hosts.local.inputs[id]?.text === "发不出去");
    expect(queue()).toEqual([]);
    expect(slice().sending).toBe(false);
  });
});

describe("重启", () => {
  it("草稿和排队都还在；离开时轮次已正常结束就接着发一次", async () => {
    await setup();
    finish();
    await until(() => slice().activeTurnId === undefined);
    void say("第二句");
    await until(() => slice().activeTurnId !== undefined);
    void say("之后再做", true);
    setInput(id, { text: "写到一半", mentions: [{ id: "x", title: "某任务" }] });
    flushInputs();
    // 只补推旧事件时不能误以为空闲：先看到历史里结束的轮次，最后一轮仍在进行。
    await connect();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(said()).toEqual(["第一句", "第二句"]);
    expect(queue()).toEqual(["之后再做"]);
    expect(state().hosts.local.inputs[id]).toEqual({ text: "写到一半", mentions: [{ id: "x", title: "某任务" }] });

    daemon.dropConnections();
    finish();
    await connect();
    await until(() => said().length === 3);
    await until(() => queue().length === 0);
    expect(said()).toEqual(["第一句", "第二句", "之后再做"]);
  });

});

describe("提问卡", () => {
  const questions: Parameters<MockDaemon["askQuestions"]>[2] = [
    { question: "哪种格式？", title: "格式", options: [{ label: "CSV", description: "能直接打开" }, { label: "JSON", description: "方便程序读" }] },
    { question: "谁可以导出？", title: "谁能导出", options: [{ label: "管理员", description: "先收紧" }, { label: "所有人", description: "不用申请" }] },
  ];
  const ask = async () => {
    const itemId = daemon.askQuestions(id, activeTurn()!, questions);
    await until(() => slice().openBatch === itemId);
    return itemId;
  };
  const idle = async () => {
    finish();
    await until(() => slice().activeTurnId === undefined);
  };
  const pick = (itemId: string, ...picks: Pick[]) => setAnswers(id, { itemId, picks });
  const card = (itemId: string) => itemsOf(daemon.sessions.get(id)!.log).find((item) => item.id === itemId);
  const batchOf = (itemId: string) => card(itemId) as Extract<ReturnType<typeof card>, { type: "questionBatch" }>;
  const last = () => itemsOf(daemon.sessions.get(id)!.log).at(-1);

  it("发卡轮未结束时请求挂起，不再需要回答，抢答拒绝后保留卡内文字", async () => {
    const reply = Promise.withResolvers<never>();
    const steer = vi.fn<() => Promise<never>>(() => reply.promise);
    await setup(true, { SteerTurn: steer });
    const itemId = await ask();
    expect(selectNeed(state(), id)).toBe("waiting");
    pick(itemId, { choice: "own", text: "表格" }, {});
    await say("补充");
    await until(() => steer.mock.calls.length === 1);
    expect(slice().openBatch).toBe(itemId);
    expect(selectNeed(state(), id)).toBeUndefined();
    expect(selectRowStatus(state(), id)).toBe("running");
    setInput(id, { text: "正在写", mentions: [] });
    reply.reject(commandError("NotPending", "Taken"));
    await until(() => queue().length === 0);
    expect(input()?.text).toBe("表格\n补充\n正在写");
    daemon.append(id, { type: "ItemUpdated", item: { ...batchOf(itemId), status: "answered", results: [{ option: 1 }, {}] } });
    await until(() => !slice().openBatch);
    expect(input()?.text).toBe("表格\n补充\n正在写");
  });

  it("其他设备先答完，卡内写过的字和正文都留在输入框，重启不重复", async () => {
    await setup();
    const itemId = await ask();
    pick(itemId, { choice: 1, text: "表格" }, { choice: "own", text: "财务" });
    setInput(id, { text: "补充", mentions: [] });
    daemon.append(id, { type: "ItemUpdated", item: { ...batchOf(itemId), status: "answered", results: [{ option: 0 }, {}] } });
    await until(() => !slice().openBatch);
    expect(input()).toEqual({ text: "表格\n财务\n补充", mentions: [] });
    expect(vi.mocked(toastError)).toHaveBeenLastCalledWith("这些问题已在别处回答", "你写的内容已保留在输入框里。");
    await connect();
    await until(() => slice().stream === "live");
    expect(input()?.text).toBe("表格\n财务\n补充");
    expect(said()).toEqual(["第一句"]);
  });

  it("选了几题又写了话，附件、引用和回答一起发出，发完清空", async () => {
    await setup();
    const itemId = await ask();
    await idle();
    const attachment = await attach("one.txt");
    pick(itemId, { choice: 1 }, {});
    setInput(id, { text: "先做最简单的 @旧任务", mentions: [{ id: "old", title: "旧任务" }] });
    void sendInput(id);
    await until(() => said().length === 2);
    expect(card(itemId)).toMatchObject({ status: "answered", results: [{ option: 1 }, {}] });
    expect(last()).toMatchObject({
      text: "Q: 哪种格式？\nA: JSON\nQ: 谁可以导出？\nA: (no answer)\n\n先做最简单的 @旧任务",
      answersTo: { itemId, text: "先做最简单的 @旧任务" }, attachments: [attachment], references: ["old"],
    });
    await until(() => queue().length === 0 && !slice().openBatch);
    expect(input()).toBeUndefined();
  });

  it("直接插话结束原生问题，只发用户原话，不误跳过旧消息之后的新问题", async () => {
    await setup();
    const turnId = activeTurn()!;
    const pending = (questionId: string) => {
      void daemon.request(id, { type: "question", parentItemId: "ask", turnId, id: questionId, status: "pending",
        canSkip: true, prompt: "怎么选？", options: [], multiSelect: false, allowFreeText: true, secret: false });
    };
    await say("之前排队的话", true);
    pending("q");
    await until(() => slice().pendingRequests.includes("q"));
    sendQueuedNow(id, state().hosts.local.outbox[id]!.items[0]!.id);
    await until(() => said().length === 2);
    expect(card("q")?.status).toBe("pending");
    await say("两个都不选");
    await until(() => !slice().pendingRequests.length);
    expect(card("q")).toMatchObject({ status: "expired", skipped: true });
    expect(selectNeed(state(), id)).toBeUndefined();
    expect(said()).toEqual(["第一句", "之前排队的话", "两个都不选"]);
  });

  it("切到子 Agent 提问时不代跳，处理后发消息会结束重新显示的主问题", async () => {
    await setup();
    const child = daemon.createSession("p", "r", {
      kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: id, parentItemId: "card",
    }).id;
    const { turn } = daemon.startTurn(child, "核对结果", undefined, false);
    for (const [source, turnId] of [[id, activeTurn()!], [child, turn.id]] as const) {
      void daemon.request(source, { type: "question", parentItemId: "ask", turnId, id: "q", status: "pending",
        canSkip: true, prompt: "怎么选？", options: [], multiSelect: false, allowFreeText: true, secret: false });
    }
    await connect();
    await until(() => slice().pendingRequests.includes("q") && !!state().sessions[child]?.pendingRequests.includes("q"));
    selectSession(id, requestKey(child, "q"));
    await say("只发给主对话");
    await until(() => said().length === 2);
    expect(card("q")?.status).toBe("pending");
    expect(state().sessions[child]?.pendingRequests).toEqual(["q"]);
    await skipQuestion(child, "q");
    await until(() => !state().sessions[child]?.pendingRequests.length);
    await say("主问题也不用选了");
    await until(() => said().length === 3);
    expect(card("q")).toMatchObject({ status: "expired", skipped: true });
  });

  it("恢复的提问卡等本次连接追平后才能跳过", async () => {
    await setup();
    const questionId = await ask();
    await idle();
    updateSlice(id, current => ({ ...current, stream: "listed" }));
    await skipQuestion(id, questionId);
    expect(daemon.received.some(m => m.type === "Request" && m.command.type === "SkipQuestion")).toBe(false);
    expect(slice().openBatch).toBe(questionId);
    updateSlice(id, current => ({ ...current, stream: "live" }));
    await skipQuestion(id, questionId);
    await until(() => !slice().openBatch);
    expect(card(questionId)).toMatchObject({ status: "skipped" });
  });

  it("点跳过不连带发出输入框的草稿，也不会选择推荐项", async () => {
    await setup();
    const questionId = await ask();
    await idle();
    setInput(id, { text: "还没写完", mentions: [] });
    await skipQuestion(id, questionId);
    await until(() => !slice().openBatch);
    expect(input()?.text).toBe("还没写完");
    expect(card(questionId)).toMatchObject({ status: "skipped" });
    expect(card(questionId)).not.toHaveProperty("results");
    expect(said()).toEqual(["第一句"]);
  });

  it("一题没答时按普通消息发送，卡片变为已跳过；没写话时不发", async () => {
    await setup();
    const itemId = await ask();
    await idle();
    pick(itemId, { text: "写了又没选" }, { choice: "own", text: "  " });
    void sendInput(id);
    expect(queue()).toEqual([]);
    void say("换个方向");
    await until(() => said().length === 2);
    expect(said()[1]).toBe("换个方向");
    expect(card(itemId)).toMatchObject({ status: "skipped" });
    expect(last()).not.toHaveProperty("answersTo");
  });

  it("能插话时回答进当前这一轮", async () => {
    await setup();
    const turnId = activeTurn();
    const itemId = await ask();
    pick(itemId, { choice: 0 }, { choice: "own", text: " 财务 " });
    void sendInput(id);
    await until(() => said().length === 2);
    expect(last()).toMatchObject({ turnId, answersTo: { itemId } });
    expect(card(itemId)).toMatchObject({ results: [{ option: 0 }, { text: "财务" }] });
  });

  it("不能插话时回答排队，本轮结束后越过卡片先发；卡片出现前排队的话随后再发", async () => {
    await setup(false);
    void say("之前排的");
    const itemId = await ask();
    pick(itemId, { choice: 0 }, {});
    expect(askedBatch(state(), id)).toBe(itemId);
    void sendInput(id);
    expect(queue()).toEqual(["", "之前排的"]);
    expect(askedBatch(state(), id)).toBeUndefined();
    expect(selectNeed(state(), id)).toBeUndefined();
    expect(selectRowStatus(state(), id)).toBe("running");
    finish();
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    expect(said()[1]).toMatch(/^Q: 哪种格式/);
    expect(queue()).toEqual(["之前排的"]);
    finish();
    await until(() => said().length === 3);
    expect(said()[2]).toBe("之前排的");
  });

  it("卡片出现前排队的话等卡片处理后再发，看到卡片后排队的话会跳过它", async () => {
    await setup(false);
    void say("之前排的");
    const itemId = await ask();
    await idle();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(queue()).toEqual(["之前排的"]);
    resumeQueue(id);
    expect(said()).toEqual(["第一句"]);
    expect(card(itemId)).toMatchObject({ status: "pending" });

    void say("不逐题答了");
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    expect(card(itemId)).toMatchObject({ status: "skipped" });
    const second = await ask();
    void say("这批也先不答");
    finish();
    await until(() => said().length === 3);
    expect(said()[2]).toBe("这批也先不答");
    expect(card(second)).toMatchObject({ status: "skipped" });
  });

  it.each([[true, "send"], [true, "steer"], [false, "queue"]] as const)("已在别处回答时，另写的话退回输入框，不重发（插话 %s，%s）", async (steer, mode) => {
    await setup(steer, { [mode === "steer" ? "SteerTurn" : "SendTurn"]: ((command: { text: string }) => {
      if (command.text === "第一句") return daemon.startTurn(id, command.text).turn;
      throw commandError("NotPending", "Settled");
    }) as never });
    const itemId = await ask();
    if (mode === "send") await idle();
    pick(itemId, { choice: 0 }, {});
    void say("另外写的");
    if (mode === "queue") finish();
    await until(() => input()?.text === "另外写的");
    expect(queue()).toEqual([]);
    expect(vi.mocked(toastError)).toHaveBeenLastCalledWith("没有发出，这些问题已在别处处理", "你另写的话已放回输入框。");
    // 卡片的新状态到了以后，选择才清掉。
    expect(input()?.answers?.itemId).toBe(itemId);
    daemon.append(id, { type: "ItemUpdated", item: { ...batchOf(itemId), status: "skipped" } });
    await until(() => !input()?.answers);
    expect(input()?.text).toBe("另外写的");
  });

  it("旧卡的回答被退回时，不动新卡里填的，正文、附件和引用照旧退回", async () => {
    await setup(false);
    const first = await ask();
    const attachment = await attach("one.txt");
    pick(first, { choice: "own", text: "原答案" }, {});
    setInput(id, { text: "  旧话 @旧任务 ", mentions: [{ id: "old", title: "旧任务", start: 5 }] });
    void sendInput(id);
    expect(queue()).toEqual(["旧话 @旧任务"]);

    // 断线期间第一张在别处答完，同一轮里又问了第二批。
    daemon.dropConnections();
    await until(() => state().hosts.local.connection.status !== "open");
    daemon.append(id, { type: "ItemUpdated", item: { ...batchOf(first), status: "answered", results: [{ option: 1 }, {}] } });
    const second = daemon.askQuestions(id, activeTurn()!, questions);
    await until(() => slice().stream === "live" && slice().openBatch === second);
    expect(queue()).toEqual(["旧话 @旧任务"]);
    expect(askedBatch(state(), id)).toBe(second);
    const picks = [{ choice: 1 }, { choice: "own" as const, text: "财务" }];
    pick(second, ...picks);
    setInput(id, { text: "新写的 @远", mentions: [{ id: "far", title: "远", peerId: "other", start: 4 }] });

    finish();
    await until(() => queue().length === 0);
    expect(input()).toEqual({
      text: "原答案\n旧话 @旧任务\n新写的 @远",
      mentions: [{ id: "old", title: "旧任务", start: 7 }, { id: "far", title: "远", peerId: "other", start: 16 }],
      attachments: [attachment], answers: { itemId: second, picks },
    });
    expect(said()).toEqual(["第一句"]);
  });

  it("轮次先结束、卡片随后才在别处处理完，排队的话接着发", async () => {
    await setup();
    void say("之前排的", true);
    const itemId = await ask();
    await idle();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(queue()).toEqual(["之前排的"]);
    daemon.append(id, { type: "ItemUpdated", item: { ...batchOf(itemId), status: "answered", results: [{ option: 0 }, {}] } });
    await until(() => said().length === 2);
    expect(said()[1]).toBe("之前排的");
    await until(() => queue().length === 0);
  });

  it("被拒绝或没能送达时选择还在，重启后也在", async () => {
    await setup();
    const itemId = await ask();
    await idle();
    const picks = [{ choice: 0 }, { choice: "own" as const, text: "财务" }];
    const session = daemon.sessions.get(id)!;
    session.session = { ...session.session, readOnly: true };
    pick(itemId, ...picks);
    void sendInput(id);
    expect(input()).toBeUndefined();
    await until(() => input()?.answers !== undefined);
    expect(input()).toMatchObject({ text: "", answers: { itemId, picks } });
    session.session = { ...session.session, readOnly: false };

    await connect();
    await until(() => slice().stream === "live");
    expect(input()?.answers).toEqual({ itemId, picks });

    void sendInput(id);
    await until(() => said().length === 2 && !slice().openBatch);
    expect(input()).toBeUndefined();
    // Agent 没收到输入，daemon 把卡恢复为等待。
    const { results: _, ...item } = batchOf(itemId);
    daemon.append(id, { type: "ItemUpdated", item: { ...item, status: "pending" } });
    finish("failed");
    await until(() => slice().openBatch === itemId);
    expect(input()?.answers).toEqual({ itemId, picks });
  });

  it("对方没有这项能力时不带回答，说的话照常发出", async () => {
    await setup(true, undefined, true, false);
    const itemId = await ask();
    await idle();
    pick(itemId, { choice: 0 }, {});
    void say("直接说");
    await until(() => said().length === 2);
    expect(said()[1]).toBe("直接说");
    await expect(clientFor("local").request({ type: "SendTurn", sessionId: id, text: "", answers: { itemId, results: [{ option: 0 }] } }))
      .rejects.toMatchObject({ error: { code: "PeerUnsupported" } });
  });

  it("模拟 daemon 按契约拒绝无效回答，卡片不随轮次结束", async () => {
    await setup();
    const itemId = await ask();
    finish("cancelled");
    await until(() => slice().activeTurnId === undefined);
    expect(slice().openBatch).toBe(itemId);
    const answer = (batch: string, results: [{ option: number }] | [{ option: number }, object]) =>
      clientFor("local").request({ type: "SendTurn", sessionId: id, text: "", answers: { itemId: batch, results } });
    await expect(answer("other", [{ option: 0 }, {}])).rejects.toMatchObject({ error: { code: "NotFound" } });
    await expect(answer(itemId, [{ option: 0 }])).rejects.toMatchObject({ error: { code: "InvalidArguments" } });
    await expect(answer(itemId, [{ option: 5 }, {}])).rejects.toMatchObject({ error: { code: "InvalidArguments" } });
    await answer(itemId, [{ option: 0 }, {}]);
    finish();
    await expect(answer(itemId, [{ option: 0 }, {}])).rejects.toMatchObject({ error: { code: "NotPending" } });
  });
});

describe("已有任务改配置", () => {
  it("随下一轮发出，生效后清掉待定的改动", async () => {
    await setup();
    useApp.setState({ selectedId: id });
    changeConfig({ permissionMode: "auto" });
    expect(daemon.sessions.get(id)!.session.config).toEqual({});
    finish();
    await until(() => slice().activeTurnId === undefined);
    void say("二");
    await until(() => slice().activeTurnId !== undefined);
    expect(slice().session?.config).toEqual({ permissionMode: "auto" });
    expect(state().nextConfig).toEqual({});
  });

  it("没发送就离开，回来恢复原样，写的话还在", async () => {
    await setup();
    selectSession(id);
    changeConfig({ permissionMode: "auto" });
    setInput(id, { text: "还没发", mentions: [] });
    selectSession(null);
    expect(state().nextConfig).toEqual({});
    selectSession(id);
    expect(input()?.text).toBe("还没发");
    expect(slice().session?.config).toEqual({});
  });

  it("排队的两句各用提交时的配置，前一句改过的不带进后一句；放回输入框时恢复那一句的", async () => {
    await setup(false);
    daemon.update(id, { ...slice().session!, config: { permissionMode: "approval-required" } });
    await until(() => slice().session?.config.permissionMode === "approval-required");
    selectSession(id);
    changeConfig({ modelId: "m", permissionMode: "full-access" });
    await say("甲");
    changeConfig({ modelId: undefined, permissionMode: "approval-required" });
    expect(state().nextConfig).toEqual({});
    await say("乙");
    await say("丙");
    const configs = () => daemon.received.flatMap((m) => m.type === "Request" && m.command.type === "SendTurn" ? [m.command.config] : []).slice(1);
    finish();
    await until(() => said().length === 2 && slice().activeTurnId !== undefined && slice().session?.config.modelId === "m");
    editQueued(id, state().hosts.local.outbox[id]!.items.find((item) => item.text === "丙")!);
    expect(sessionConfig(state(), id)).toEqual({ permissionMode: "approval-required" });
    finish();
    await until(() => said().length === 3);
    expect(configs()).toEqual([{ modelId: "m", permissionMode: "full-access" }, { permissionMode: "approval-required" }]);
  });

  it("没改过选择的直接发送不带配置", async () => {
    await setup();
    finish();
    await until(() => slice().activeTurnId === undefined);
    await say("二");
    await until(() => said().length === 2);
    expect(daemon.received.flatMap((m) => m.type === "Request" && m.command.type === "SendTurn" ? [m.command] : []).at(-1)).not.toHaveProperty("config");
  });

  it("排队的话离开后仍用提交时选的配置；放回输入框时选择也回来", async () => {
    await setup(false);
    selectSession(id);
    changeConfig({ permissionMode: "auto" });
    await say("二");
    await say("三");
    selectSession(null);
    const [, third] = state().hosts.local.outbox[id]!.items;
    editQueued(id, third!);
    expect(state().nextConfig[id]).toEqual({ permissionMode: "auto" });
    finish();
    await until(() => said().length === 2);
    expect(daemon.sessions.get(id)!.session.config).toEqual({ permissionMode: "auto" });
  });
});

describe("交接到新对话", () => {
  const handoffs = () => daemon.received.flatMap((m) => m.type === "Request" && m.command.type === "Handoff" ? [m] : []);
  const itemsIn = (key: string) => itemsOf(daemon.sessions.get(key)!.log);
  const others = () => [...daemon.sessions.keys()].filter((key) => key !== id);
  /** 聊过一轮，已打开，选好换成 b，写好下一句。 */
  const ready = async (commands?: CommandHandlers) => {
    await setup(true, commands);
    finish();
    await until(() => slice().activeTurnId === undefined);
    selectSession(id);
    vi.mocked(toastError).mockClear();
    pickHandoff(id, { runtimeId: "b", remote: undefined });
    setInput(id, { text: "接着做", mentions: [] });
  };

  it("选了不切换；取消或选回原来的 Agent 就恢复", async () => {
    await ready();
    expect(state().handoffs[id]).toMatchObject({ runtimeId: "b" });
    expect(slice().session?.runtimeId).toBe("r");
    expect(handoffs()).toEqual([]);
    cancelHandoff(id);
    expect(state().handoffs).toEqual({});
    pickHandoff(id, { runtimeId: "b", remote: undefined });
    pickHandoff(id, { runtimeId: "r", remote: undefined });
    expect(state().handoffs).toEqual({});
    await sendInput(id);
    await until(() => said().length === 2);
    expect(others()).toEqual([]);
  });

  it("发送时交接，带上选好的配置，首句连同附件和引用发到新对话；连点只交接一次", async () => {
    await ready();
    const attachment = await attach("one.txt");
    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    setInput(id, { text: "参考 @旧任务", mentions: [{ id: other, title: "旧任务" }] });
    changeConfig({ permissionMode: "auto" });
    expect(state().nextConfig).toEqual({});
    await Promise.all([sendHandoff(id), sendHandoff(id)]);
    const next = state().selectedId!;
    expect(next).not.toBe(id);
    expect(handoffs().map((m) => m.command)).toEqual([{ type: "Handoff", sessionId: id, toRuntimeId: "b", config: { permissionMode: "auto" } }]);
    await until(() => itemsIn(next).some((item) => item.type === "userMessage"));
    expect(itemsIn(next)).toMatchObject([
      { type: "handoff", fromSessionId: id }, { type: "userMessage", text: "参考 @旧任务", attachments: [attachment], references: [other] },
    ]);
    expect(itemsIn(id).at(-1)).toMatchObject({ type: "handoffTo", toSessionId: next });
    expect(said()).toEqual(["第一句"]);
    expect(state().hosts.local.inputs[id]).toBeUndefined();
    expect(state().handoffs).toEqual({});
  });

  it("交接失败留在原对话，写的话和选择都在，再点能重试", async () => {
    const commands: CommandHandlers = { Handoff: () => { throw commandError("InternalError", "Start failed"); } };
    await ready(commands);
    await sendHandoff(id);
    expect(state().selectedId).toBe(id);
    expect(state().hosts.local.inputs[id]?.text).toBe("接着做");
    expect(state().handoffs[id]).toMatchObject({ runtimeId: "b" });
    expect(state().handoffs[id]).not.toHaveProperty("sending");
    expect(toastError).toHaveBeenCalledOnce();
    delete commands.Handoff;
    await sendHandoff(id);
    const [first, second] = handoffs();
    expect(second!.requestId).not.toBe(first!.requestId);
    expect(others()).toEqual([state().selectedId]);
  });

  it("首句没发出去时停在新对话，内容还在，再发不重复建对话", async () => {
    const commands: CommandHandlers = {};
    await ready(commands);
    commands.SendTurn = () => { throw commandError("InternalError", "Send failed"); };
    await sendHandoff(id);
    const next = state().selectedId!;
    await until(() => state().hosts.local.inputs[next]?.text === "接着做");
    expect(state().hosts.local.inputs[id]).toBeUndefined();
    delete commands.SendTurn;
    await sendInput(next);
    await until(() => itemsIn(next).some((item) => item.type === "userMessage"));
    expect(others()).toEqual([next]);
    expect(handoffs()).toHaveLength(1);
  });

  it("回执丢了，重连后用同一个请求拿回新对话，不会多建", async () => {
    await ready();
    const client = clientFor("local");
    const request = client.request.bind(client);
    let dropped = false;
    vi.spyOn(client, "request").mockImplementation((command, requestId) => {
      const response = request(command, requestId);
      if (command.type === "Handoff" && !dropped) {
        dropped = true;
        daemon.dropConnections();
      }
      return response;
    });
    await sendHandoff(id);
    // 断开时留在原对话，选择和请求 ID 都在。
    expect(state().selectedId).toBe(id);
    await until(() => state().hosts.local.connection.status === "open" && slice().stream === "live");
    await sendHandoff(id);
    expect(others()).toEqual([state().selectedId]);
    expect(new Set(handoffs().map((m) => m.requestId)).size).toBe(1);
  });

  it("正在跑时不交接；切到别的对话再回来，选择恢复原样，写的话还在", async () => {
    await ready();
    cancelHandoff(id);
    await sendInput(id);
    await until(() => slice().activeTurnId !== undefined);
    pickHandoff(id, { runtimeId: "b", remote: undefined });
    setInput(id, { text: "再接着做", mentions: [] });
    await sendHandoff(id);
    expect(handoffs()).toEqual([]);
    expect(state().hosts.local.inputs[id]?.text).toBe("再接着做");
    const other = daemon.createSession("p", "r").id;
    openSession(other, "local");
    await until(() => state().selectedId === other);
    expect(state().handoffs).toEqual({});
    selectSession(id);
    expect(state().hosts.local.inputs[id]?.text).toBe("再接着做");
  });
});

describe("Domo 和话题换 Agent", () => {
  const commands = () => daemon.received.flatMap((m) => m.type === "Request" && ["Handoff", "SendTurn"].includes(m.command.type) ? [m.command] : []);
  const main = crypto.randomUUID();
  const cards = () => itemsOf(daemon.sessions.get(id)!.log).filter((item) => item.type === "contextRefresh").length;
  /** 话题里选好换成 b，写好下一句。spoken 为 false 时还没说过话。 */
  const ready = async (spoken = true, handlers?: CommandHandlers) => {
    await setup(true, handlers);
    if (spoken) {
      finish();
      await until(() => slice().activeTurnId === undefined);
      daemon.update(id, { ...slice().session!, topicOf: main, canDelegate: false });
    } else {
      id = daemon.createSession("p", "r", { topicOf: main, canDelegate: false }).id;
      daemon.startRun(id);
      openSession(id, "local");
    }
    await until(() => slice().stream === "live" && !!slice().session?.topicOf);
    selectSession(id);
    vi.mocked(toastError).mockClear();
    daemon.received.length = 0;
    pickHandoff(id, { runtimeId: "b", remote: undefined });
    setInput(id, { text: "接着做", mentions: [] });
  };

  it("选了不发送什么都不发生；发送时先换再发，各一次，留在原对话，只有一张整理卡片", async () => {
    await ready();
    changeConfig({ permissionMode: "auto" });
    expect(commands()).toEqual([]);
    expect(cards()).toBe(0);
    useApp.setState({ sessionOrder: ["other", id] });
    await Promise.all([sendInput(id), sendHandoff(id)]);
    await until(() => said().length === 2);
    expect(commands()).toEqual([
      { type: "Handoff", sessionId: id, toRuntimeId: "b", config: { permissionMode: "auto" } }, { type: "SendTurn", sessionId: id, text: "接着做", skipQuestions: [] },
    ]);
    expect(cards()).toBe(1);
    expect(state().sessionOrder).toEqual(["other", id]);
    expect(state()).toMatchObject({ selectedId: id, handoffs: {}, nextConfig: {} });
    expect(slice().session).toMatchObject({ runtimeId: "b", config: { permissionMode: "auto" } });
    expect(input()).toBeUndefined();
  });

  it("还没说过话时换 Agent 不留整理卡片", async () => {
    await ready(false);
    await sendHandoff(id);
    await until(() => said().length === 1);
    expect(slice().session?.runtimeId).toBe("b");
    expect(cards()).toBe(0);
  });

  it("换不成时留在原 Agent，内容和选择都在，也不发给原 Agent；期间离开也不丢，再发只发一次", async () => {
    const gate = Promise.withResolvers<void>();
    const handlers: CommandHandlers = { Handoff: async () => { await gate.promise; throw commandError("InternalError", "Start failed"); } };
    await ready(true, handlers);
    const sending = sendHandoff(id);
    selectSession(null);
    expect(state().handoffs[id]).toMatchObject({ sending: true });
    gate.resolve();
    await sending;
    expect(toastError).toHaveBeenCalledOnce();
    expect(commands().map(({ type }) => type)).toEqual(["Handoff"]);
    selectSession(id);
    expect(slice().session?.runtimeId).toBe("r");
    expect(input()?.text).toBe("接着做");
    expect(state().handoffs[id]).toMatchObject({ runtimeId: "b" });
    delete handlers.Handoff;
    await sendHandoff(id);
    await until(() => said().length === 2);
    expect(said()).toEqual(["第一句", "接着做"]);
  });

  it("离开后恢复原样，文字还在；去 Domo 的设置页不算离开", async () => {
    await ready();
    useApp.setState({ page: "superAgent" });
    expect(state().handoffs[id]).toMatchObject({ runtimeId: "b" });
    useApp.setState({ page: "settings" });
    expect(state().handoffs).toEqual({});
    useApp.setState({ page: undefined });
    expect(slice().session?.runtimeId).toBe("r");
    expect(input()?.text).toBe("接着做");
    expect(commands()).toEqual([]);
  });

  it("换好了但回执丢了，重连后直接发出，不再换一次", async () => {
    await ready();
    const client = clientFor("local");
    const request = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation((command, requestId) => {
      const response = request(command, requestId);
      if (command.type === "Handoff") daemon.dropConnections();
      return response;
    });
    await sendHandoff(id);
    expect(input()?.text).toBe("接着做");
    await until(() => state().hosts.local.connection.status === "open" && slice().stream === "live" && slice().session?.runtimeId === "b");
    await sendInput(id);
    await until(() => said().length === 2);
    expect(cards()).toBe(1);
    expect(new Set(commands().map(({ type }) => type))).toEqual(new Set(["Handoff", "SendTurn"]));
    expect(state().handoffs).toEqual({});
  });

  it("从提问卡上发送也先换 Agent，回答一起带上", async () => {
    await ready();
    const turn = daemon.startTurn(id, "问", undefined, false).turn.id;
    const itemId = daemon.askQuestions(id, turn, [{ question: "选哪个？", title: "选择", options: [{ label: "甲", description: "快" }, { label: "乙", description: "稳" }] }]);
    daemon.endTurn(id, turn, "completed");
    await until(() => slice().openBatch === itemId && slice().activeTurnId === undefined);
    setInput(id, { text: "", mentions: [] });
    setAnswers(id, { itemId, picks: [{ choice: 1 }] });
    await sendInput(id);
    await until(() => slice().openBatch === undefined);
    expect(commands()).toMatchObject([{ type: "Handoff" }, { type: "SendTurn", text: "", answers: { itemId, results: [{ option: 1 }] } }]);
    expect(input()).toBeUndefined();
  });
});

const files = () => state().hosts.local.inputs[id]?.attachments ?? [];
async function attach(name: string) {
  attachFiles(id, [new File([name], name, { type: "text/plain" })]);
  const fileId = files().at(-1)!.id;
  await until(() => !uploads.getState()[fileId]);
  return files().find((a) => a.id === fileId)!;
}

describe("附件", () => {
  it("逐个拒绝空文件、目录、超限和第 21 个附件，移除中的上传不会复活", async () => {
    await setup();
    vi.mocked(toastError).mockClear();
    const directory = new File(["x"], "folder");
    vi.spyOn(directory, "slice").mockImplementation(() => { throw new Error("EISDIR"); });
    const large = new File(["x"], "large");
    Object.defineProperty(large, "size", { value: 20 * 1024 * 1024 + 1 });
    attachFiles(id, [new File([], "empty"), directory, large]);
    await until(() => !files().length);
    attachFiles(id, Array.from({ length: 21 }, (_, n) => new File(["x"], n + ".txt")));
    expect(files()).toHaveLength(20);
    for (const file of files()) removeAttachment(id, file.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(files()).toEqual([]);
    expect(Object.keys(uploads.getState())).toEqual([]);
    expect(vi.mocked(toastError).mock.calls.map(([name]) => name).sort()).toEqual(["20.txt", "empty", "folder", "large"]);
    expect(daemon.received.some((m) => m.type === "Request" && m.command.type === "UploadAttachment")).toBe(false);
  });

  it("内容相同的附件只留先加的一个，同名但内容不同的都留；先加的传失败了就顺便重传", async () => {
    const commands: CommandHandlers = { UploadAttachment: () => { throw commandError("DiskFull", "disk full"); } };
    await setup(true, commands);
    const text = (name: string, content: string) => new File([content], name, { type: "text/plain" });
    vi.mocked(toastManager.add).mockClear();
    attachFiles(id, [text("a.txt", "same"), text("a.txt", "diff")]);
    const kept = files();
    await until(() => kept.every((file) => uploads.getState()[file.id]?.status.error));
    delete commands.UploadAttachment;
    // 连着添加两次，第二次要等前一次处理完再比较。
    attachFiles(id, [text("a.txt", "same")]);
    attachFiles(id, [text("b.txt", "same")]);
    await until(() => vi.mocked(toastManager.add).mock.calls.length === 2);
    await until(() => !uploads.getState()[kept[0]!.id]);
    expect(files().map((file) => file.id)).toEqual(kept.map((file) => file.id));
    expect(vi.mocked(toastManager.add).mock.calls.map(([toast]) => toast.description)).toEqual(["a.txt", "b.txt（和 a.txt 内容相同）"]);
  });

  it("比对期间移除了先加的附件，后加的照常留下", async () => {
    await setup();
    vi.mocked(toastManager.add).mockClear();
    await attach("same");
    const old = files()[0]!;
    const next = new File(["same"], "next.txt", { type: "text/plain" });
    // 读完新附件、正要比较时，用户移除了旧的。
    const read = next.arrayBuffer.bind(next);
    vi.spyOn(next, "arrayBuffer").mockImplementation(async () => {
      removeAttachment(id, old.id);
      return read();
    });
    attachFiles(id, [next]);
    await until(() => files().length === 1 && !uploads.getState()[files()[0]!.id]);
    expect(files().map(({ name }) => name)).toEqual(["next.txt"]);
    expect(toastManager.add).not.toHaveBeenCalled();
  });

  it("文字和引用变化时保留附件，纯附件可以插话，队列和撤回编辑保留两边的附件", async () => {
    await setup(true, undefined, false);
    const one = await attach("one.txt");
    setInput(id, { text: "写字", mentions: [] });
    setInput(id, { text: "", mentions: [] });
    expect(files()).toEqual([one]);
    await sendInput(id);
    expect(state().hosts.local.inputs[id]).toBeUndefined();
    await until(() => said().length === 2 && queue().length === 0);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ text: "", attachments: [one] });
    const two = await attach("two.txt");
    const other = daemon.createSession("p", "r").id;
    setInput(id, { text: "参考", mentions: [{ id: other, title: "任务" }] });
    await sendInput(id);
    const queued = state().hosts.local.outbox[id]!.items[0]!;
    expect(queued.attachments).toEqual([two]);
    const three = await attach("three.txt");
    editQueued(id, queued);
    expect(files()).toEqual([two, three]);
    await sendInput(id);
    finish();
    await until(() => said().length === 3);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ text: "参考", references: [other], attachments: [two, three] });
  });

  it("准备和上传失败时拦住发送，重试沿用原 ID，文字为空也能重启恢复", async () => {
    const commands: CommandHandlers = { UploadAttachment: () => { throw commandError("DiskFull", "disk full"); } };
    await setup(true, commands);
    attachFiles(id, [new File(["retry"], "retry")]);
    const fileId = files()[0]!.id;
    await say("不能丢");
    await until(() => !!uploads.getState()[fileId]?.status.error);
    await sendInput(id);
    expect(said()).toEqual(["第一句"]);
    expect(state().hosts.local.inputs[id]?.text).toBe("不能丢");
    delete commands.UploadAttachment;
    retryAttachment(id, fileId);
    await until(() => !uploads.getState()[fileId]);
    setInput(id, { text: "", mentions: [] });
    const done = files()[0]!;
    expect(done.id).toBe(fileId);
    attachFiles(id, [new File(["pending"], "pending")]);
    expect(files()).toHaveLength(2);
    await connect();
    expect(files()).toEqual([done]);
    expect(await (await attachmentBlob("local", done)).text()).toBe("retry");
  });

  it("分段传输，丢失回执后用同一 ID 重发首段，从已收位置继续，读取合并并缓存", async () => {
    await setup();
    const bytes = new Uint8Array(2 * CHUNK + 17);
    bytes[CHUNK] = 255;
    bytes[bytes.length - 1] = 123;
    const client = clientFor("local");
    const request = client.request.bind(client);
    let dropped = false;
    vi.spyOn(client, "request").mockImplementation((command, requestId) => {
      const response = request(command, requestId);
      if (command.type === "UploadAttachment" && command.offset === CHUNK && !dropped) {
        dropped = true;
        daemon.dropConnections();
      }
      return response;
    });
    attachFiles(id, [new File([bytes], "data.bin")]);
    const fileId = files()[0]!.id;
    await until(() => !!uploads.getState()[fileId]?.waiting);
    expect(uploads.getState()[fileId]!.status.progress).toBe(CHUNK / bytes.length);
    await until(() => !uploads.getState()[fileId]);
    const chunks = daemon.received.flatMap((message) =>
      message.type === "Request" && message.command.type === "UploadAttachment" ? [message.command] : []);
    expect(chunks.map((c) => c.offset)).toEqual([0, CHUNK, 0, 2 * CHUNK]);
    expect(chunks.every((c) => c.attachmentId === fileId)).toBe(true);
    const file = files()[0]!;
    const count = () => daemon.received.filter((m) => m.type === "Request" && m.command.type === "ReadAttachment").length;
    expect((await attachmentBlob("local", file)).size).toBe(file.size);
    expect(count()).toBe(0);
    await connect();
    const both = await Promise.all([attachmentBlob("local", file), attachmentBlob("local", file)]);
    expect(both[0]).toBe(both[1]);
    expect(new Uint8Array(await both[0].arrayBuffer()).every((n, i) => n === bytes[i])).toBe(true);
    expect(await attachmentBlob("local", file)).toBe(both[0]);
    expect(count()).toBe(3);
  });

  it("附件过期时整条退回，用户移除后才能只发文字", async () => {
    await setup();
    const gone = { id: crypto.randomUUID(), name: "old", size: 1, mimeType: "text/plain" };
    setInput(id, { text: "一起发", mentions: [], attachments: [gone] });
    await sendInput(id);
    setInput(id, { text: "新草稿", mentions: [] });
    await until(() => files().length === 1);
    expect(files()).toEqual([gone]);
    expect(state().hosts.local.inputs[id]?.text).toBe("一起发\n新草稿");
    expect(queue()).toEqual([]);
    expect(said()).toEqual(["第一句"]);
    expect(toastError).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("附件"));
    removeAttachment(id, gone.id);
    await sendInput(id);
    await until(() => said().length === 2);
    expect(said()[1]).toBe("一起发\n新草稿");
  });

  it("退回基础中继时保存附件草稿，恢复完整中继后原样发送", async () => {
    await setup();
    const attachment = await attach("one");
    const host = state().hosts.local;
    updateHost(host.id, { relayTier: "ordinary", features: { ...host.features, attachments: false } });
    await sendInput(id);
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("基础中继不支持附件"));
    expect(files()).toEqual([attachment]);
    expect(said()).toEqual(["第一句"]);
    updateHost(host.id, { relayTier: "full", features: host.features });
    await sendInput(id);
    await until(() => files().length === 0);
    expect(daemon.received.some(m => m.type === "Request" &&
      (m.command.type === "SteerTurn" || m.command.type === "SendTurn") && m.command.attachments?.includes(attachment.id))).toBe(true);
  });

  it("旧版本不收附件，也不能发送已存在的附件草稿", async () => {
    await setup();
    const one = await attach("one");
    const host = state().hosts.local;
    updateHost(host.id, { features: { ...host.features, attachments: false } });
    expect(canAttach(state(), id)).toBe(false);
    attachFiles(id, [new File(["x"], "other")]);
    await sendInput(id);
    expect(files()).toEqual([one]);
    expect(said()).toEqual(["第一句"]);
  });
});

describe("输入建议", () => {
  const pulls = () => daemon.received.flatMap((m) => m.type === "Request" && m.command.type === "SuggestInput" ? [m.command] : []);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

  let stop: () => void;
  afterEach(() => stop?.());

  function watch() {
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);
    stop = watchSuggestion(id);
    return page;
  }

  it("只看当前任务，正常结束后拉取，采纳只填不发，输入再删除时重新显示", async () => {
    await setup();
    const turnId = activeTurn();
    const page = watch();
    finish();
    await until(() => slice().lastTurn?.status === "completed");
    expect(pulls()).toHaveLength(0);
    useApp.setState({ selectedId: id, page: "settings" });
    await tick();
    expect(pulls()).toHaveLength(0);
    page.hidden = true;
    useApp.setState({ page: undefined });
    await tick();
    expect(pulls()).toHaveLength(0);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    await until(() => pulls().length === 1);
    expect(pulls()[0]).toEqual({ type: "SuggestInput", sessionId: id, turnId });
    setInput(id, { text: "自己写", mentions: [] });
    acceptSuggestion(id);
    expect(state().hosts.local.inputs[id]?.text).toBe("自己写");
    setInput(id, { text: "", mentions: [] });
    await until(() => pulls().length === 2);
    await tick();
    acceptSuggestion(id);
    expect(state().hosts.local.inputs[id]?.text).toBe("跑一下测试，确认改动生效");
    expect(said()).toEqual(["第一句"]);
    expect(queue()).toEqual([]);
  });

  it("输入框有附件、排队、有待答、只读、受托、插件、未追平和旧端均不请求", async () => {
    await setup();
    const one = await attach("one");
    watch();
    useApp.setState({ selectedId: id });
    finish();
    await until(() => !!slice().lastTurn);
    const clean = slice();
    const session = clean.session!;
    updateOutbox(id, () => ({ items: [{ id: "q", text: "queued", mentions: [] }] }));
    removeAttachment(id, one.id);
    await tick();
    updateSlice(id, () => ({ ...clean, pendingRequests: ["a"] }));
    updateOutbox(id, () => ({ items: [] }));
    await tick();
    for (const change of [
      { stream: "listed" as const }, { sending: true }, { session: { ...session, readOnly: true } },
      { session: { ...session, delegatedFrom: { sessionId: "p", delegationId: "d" } } },
      { pluginTurns: { [clean.latestTurn!.id]: { pluginId: "test", runId: "r" } } },
    ]) {
      updateSlice(id, () => ({ ...clean, ...change }));
      await tick();
    }
    const { features } = state().hosts.local;
    updateHost("local", { features: { ...features, inputSuggestions: false } });
    updateSlice(id, () => clean);
    await tick();
    expect(pulls()).toHaveLength(0);
    updateHost("local", { features });
    await until(() => pulls().length === 1);
  });

  it.each(["failed", "cancelled"] as const)("%s 的轮次没有建议", async (status) => {
    await setup();
    watch();
    useApp.setState({ selectedId: id });
    finish(status);
    await until(() => slice().lastTurn?.status === status);
    expect(pulls()).toEqual([]);
  });

  it.each(["切走", "输入文字", "附件", "新一轮", "断线"] as const)("%s 后丢弃迟到的回包", async how => {
    let finishPull!: () => void;
    const late = new Promise<void>((resolve) => { finishPull = resolve; });
    await setup(true, { SuggestInput: async () => {
      await late;
      return { type: "InputSuggestion", text: "过时了" };
    } });
    watch();
    useApp.setState({ selectedId: id });
    finish();
    await until(() => pulls().length === 1);
    if (how === "切走") useApp.setState({ selectedId: null });
    if (how === "输入文字") setInput(id, { text: "draft", mentions: [] });
    if (how === "附件") await attach("one");
    if (how === "新一轮") await say("next");
    if (how === "断线") daemon.setOnline(false);
    finishPull();
    await tick();
    acceptSuggestion(id);
    expect(state().hosts.local.inputs[id]?.text).not.toBe("过时了");
    expect(pulls()).toHaveLength(1);
  });
});

it("历史附件缓存限制为 32 份，保存启用系统下载并释放地址", async () => {
  await setup();
  const client = clientFor("local");
  const readCount = () => daemon.received.filter((m) => m.type === "Request" && m.command.type === "ReadAttachment").length;
  const historyFiles = [];
  for (let i = 0; i < 33; i++) {
    const { attachment } = await client.request({
      type: "UploadAttachment", attachmentId: crypto.randomUUID(), name: i + ".txt", size: 1, offset: 0, data: "eA==",
    });
    historyFiles.push(attachment!);
    await attachmentBlob("local", attachment!);
  }
  await attachmentBlob("local", historyFiles[32]!);
  expect(readCount()).toBe(33);
  await attachmentBlob("local", historyFiles[0]!);
  expect(readCount()).toBe(34);
  const link = { click: vi.fn<() => void>(), download: "", href: "" };
  vi.stubGlobal("document", { createElement: () => link });
  const revoked = vi.spyOn(URL, "revokeObjectURL");
  try {
    await saveAttachment("local", historyFiles[0]!);
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.download).toBe("0.txt");
    expect(link.href).toMatch(/^blob:/);
    await until(() => revoked.mock.calls.some(([url]) => url === link.href));
    expect(readCount()).toBe(34);
  } finally {
    revoked.mockRestore();
  }
});

describe("长文字", () => {
  const longText = "长".repeat(MAX_TEXT / 3) + "。";
  const idle = async () => {
    await setup();
    finish();
    await until(() => slice().activeTurnId === undefined);
    vi.mocked(toastError).mockClear();
  };

  it("刚好到上限的照常发送，超过一个字就拦住；转成附件后引用还在，补一句能发", async () => {
    await idle();
    void say(longText.slice(0, -1));
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    finish();
    await until(() => slice().activeTurnId === undefined);

    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    const text = "参考 @旧任务 " + longText;
    setInput(id, { text, mentions: [{ id: other, title: "旧任务" }] });
    await sendInput(id);
    expect(toastError).toHaveBeenCalledOnce();
    expect(input()?.text).toBe(text);
    expect(said()).toHaveLength(2);

    attachInput(id);
    expect(input()).toMatchObject({ text: "@旧任务 ", mentions: [{ id: other, start: 0 }], attachments: [{ name: "长文字.txt", mimeType: "text/plain" }] });
    await until(() => !Object.keys(uploads.getState()).length);
    const file = files()[0]!;
    expect(await (await attachmentBlob("local", file)).text()).toBe(text);
    setInput(id, { ...input()!, text: "@旧任务 总结一下" });
    await sendInput(id);
    await until(() => said().length === 3);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ text: "@旧任务 总结一下", attachments: [file], references: [other] });
  });

  it("插话和交接也拦住，内容留在输入框", async () => {
    await setup();
    await say(longText);
    expect(input()?.text).toBe(longText);
    expect(queue()).toEqual([]);
    finish();
    await until(() => slice().activeTurnId === undefined);
    pickHandoff(id, { runtimeId: "b", remote: undefined });
    await sendHandoff(id);
    expect(input()?.text).toBe(longText);
    expect(daemon.received.some((m) => m.type === "Request" && m.command.type === "Handoff")).toBe(false);
    cancelHandoff(id);
  });

  it("名字不重复；附件满了就不转，文字不动", async () => {
    await idle();
    setInput(id, { text: longText, mentions: [] });
    expect(attachText(id, longText)).toBe(true);
    expect(attachText(id, longText + "二")).toBe(true);
    expect(files().map(({ name }) => name)).toEqual(["长文字.txt", "长文字 2.txt"]);
    await until(() => !Object.keys(uploads.getState()).length);
    attachFiles(id, Array.from({ length: 18 }, (_, n) => new File([`${n}`], `${n}.txt`)));
    attachInput(id);
    expect(files()).toHaveLength(20);
    expect(input()?.text).toBe(longText);
    expect(toastError).toHaveBeenCalledOnce();
    await until(() => !Object.keys(uploads.getState()).length);
  });

  it.each(["SendTurn", "SteerTurn"] as const)("旧版本留下的超长 %s 不再断线重连，退回输入框，后面的停住", async (type) => {
    await idle();
    const huge = "长".repeat(400_000);
    const sent = { type, sessionId: id, text: huge, ...(type === "SteerTurn" && { turnId: "old" }) } as SendTurn | SteerTurn;
    // 和主进程一样，收到超长的帧就断开。
    const { open } = daemon;
    daemon.open = async (handlers, route) => {
      const transport = await open(handlers, route);
      return { ...transport, send: (line) => new TextEncoder().encode(line).length > MAX_LINE_BYTES ? daemon.dropConnections() : transport.send(line) };
    };
    updateOutbox(id, () => ({ items: [{ id: "old", text: huge, mentions: [], sent, direct: type === "SendTurn" }, { id: "next", text: "下一条", mentions: [] }] }));
    flushInputs();
    await connect();
    await until(() => input()?.text === huge);
    const hellos = () => daemon.received.filter((m) => m.type === "Hello").length;
    const before = hellos();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(hellos()).toBe(before);
    expect(state().hosts.local.connection.status).toBe("open");
    expect(state().hosts.local.outbox[id]).toMatchObject({ paused: true, items: [{ text: "下一条" }] });
    expect(said()).toEqual(["第一句"]);
    expect(slice().sending).toBe(false);
  });

  it("旧版本排队、还没发过的长文字轮到时退回输入框", async () => {
    await setup();
    updateOutbox(id, () => ({ items: [{ id: "old", text: longText, mentions: [] }] }));
    finish();
    await until(() => input()?.text === longText);
    expect(queue()).toEqual([]);
    expect(said()).toEqual(["第一句"]);
  });
});

describe("回复里的选择和表单", () => {
  const card = "```ui choice\ntitle: 先做哪一种？\n\n| 选项 |\n| --- |\n| 先改手机 |\n| 先改桌面 |\n```";
  const answer = "先做哪一种？先改手机";
  /** Agent 在当前这一轮写完一条带卡片的回复。 */
  const show = async (text = card) => {
    const itemId = daemon.id("card");
    daemon.append(id, { type: "ItemAdded", item: { type: "agentMessage", id: itemId, turnId: activeTurn()!, status: "completed", text } });
    await until(() => slice().index[itemId] !== undefined);
    return itemId;
  };
  const idle = async () => {
    finish();
    await until(() => !slice().activeTurnId);
  };
  const status = (itemId: string, index = 0) => askStatus(state(), id, itemId, index);

  it("作为普通消息发出，途中和收下后都不能再答，输入框里的草稿不动", async () => {
    await setup();
    const itemId = await show();
    await idle();
    setInput(id, { text: "写到一半", mentions: [] });
    expect(status(itemId)).toEqual({ type: "open" });
    const seen: string[] = [];
    const stop = useApp.subscribe(() => seen.push(status(itemId).type));
    sendCard(id, itemId, answer);
    sendCard(id, itemId, answer);
    await until(() => status(itemId).type === "answered");
    stop();
    expect(new Set(seen)).toEqual(new Set(["sending", "answered"]));
    expect(said()).toEqual(["第一句", answer]);
    expect(lastMessage()).not.toHaveProperty("origin");
    expect(input()?.text).toBe("写到一半");
    expect(queue()).toEqual([]);
  });

  it("卡片插话送达不明时保留卡片填写，不改草稿也不自动重发", async () => {
    await setup(true, { SteerTurn: () => { throw commandError("SteerUnconfirmed", "Missing confirmation"); } });
    const itemId = await show();
    const key = askKey(id, itemId, 0);
    useAskDrafts.setState({ [key]: ["先改手机"] });
    setInput(id, { text: "写到一半", mentions: [] });
    sendCard(id, itemId, answer);
    await until(() => queue().length === 0);
    await idle();
    expect(input()?.text).toBe("写到一半");
    expect(useAskDrafts.getState()[key]).toEqual(["先改手机"]);
    expect(said()).toEqual(["第一句"]);
  });

  it("不能插话时排队，从队列移除后又能答", async () => {
    await setup(false);
    const itemId = await show();
    sendCard(id, itemId, answer);
    expect(queue()).toEqual([answer]);
    expect(status(itemId)).toEqual({ type: "queued", values: ["先改手机"] });
    editQueued(id, state().hosts.local.outbox[id]!.items[0]!);
    expect(status(itemId)).toEqual({ type: "open" });
    expect(input()?.text).toBe(answer);
  });

  it("没被收下时留在队列里，可以接着发", async () => {
    const commands: CommandHandlers = {};
    await setup(true, commands);
    const itemId = await show();
    await idle();
    commands.SendTurn = () => { throw commandError("TargetOffline", "Offline"); };
    sendCard(id, itemId, answer);
    await until(() => !!state().hosts.local.outbox[id]?.paused);
    expect(status(itemId).type).toBe("queued");
    expect(input()).toBeUndefined();
    delete commands.SendTurn;
    resumeQueue(id);
    await until(() => status(itemId).type === "answered");
    expect(said()).toEqual(["第一句", answer]);
  });

  it("断线、有提问在等或说过别的话时不能发", async () => {
    await setup();
    const itemId = await show();
    daemon.askQuestions(id, activeTurn()!, [{ title: "范围", question: "做哪些？", options: [{ label: "甲", description: "一" }, { label: "乙", description: "二" }] }]);
    await until(() => slice().openBatch !== undefined);
    expect(cardBlock(state(), id)).toBe("reply.question");
    sendCard(id, itemId, answer);
    expect(queue()).toEqual([]);
    void say("都先不做");
    await until(() => status(itemId).type === "skipped");
    daemon.setOnline(false);
    await until(() => cardBlock(state(), id) === "reply.offline");
    sendCard(id, itemId, answer);
    expect(queue()).toEqual([]);
  });

  it("没发送的选择切换对话后还在，只读的对话里只供查看", async () => {
    await setup();
    const itemId = await show();
    useAskDrafts.setState({ [askKey(id, itemId, 0)]: ["先改桌面"] });
    selectSession(null);
    selectSession(id);
    expect(useAskDrafts.getState()[askKey(id, itemId, 0)]).toEqual(["先改桌面"]);
    for (const change of [{ readOnly: true }, { archived: true }, { topicOf: "a" }, { delegatedFrom: { sessionId: "a", delegationId: "d" } }, { parentSessionId: "a" }]) {
      const { session } = slice();
      updateSlice(id, now => ({ ...now, session: { ...session!, ...change } }));
      expect(status(itemId)).toEqual({ type: "view" });
      updateSlice(id, now => ({ ...now, session: session! }));
    }
    expect(status("没有这条")).toEqual({ type: "view" });
  });
});
