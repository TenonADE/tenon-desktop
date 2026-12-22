// 发送、插话和排队：连一个可控的模拟 daemon，重点是断线、抢跑和重启时不丢字、不重发。
import type { Runtime } from "@tenonade/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { itemsOf, MockDaemon } from "../lib/mock/mock-daemon";
import { changeConfig, decideDelegation, editQueued, resumeQueue, sendInput, sendQueuedNow, startClient } from "./actions";
import { flushInputs, setInput } from "./outbox";
import { useApp } from "./store";

let daemon: MockDaemon;
vi.mock("../lib/mock/scenario", () => ({ createDemoDaemon: () => daemon }));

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
const queue = () => state().outbox[id]?.items.map((item) => item.text) ?? [];
/** daemon 收下的用户消息，按顺序。 */
const said = () => itemsOf(daemon.sessions.get(id)!.log).flatMap((item) => (item.type === "userMessage" ? [item.text] : []));
const activeTurn = () => daemon.sessions.get(id)!.activeTurn?.id;
const finish = (status: "completed" | "failed" | "cancelled" = "completed") => daemon.endTurn(id, activeTurn()!, status);
const say = (text: string, queued = false) => {
  setInput(id, { text, mentions: [] });
  return sendInput(id, queued);
};
const connect = async () => {
  startClient(true, null);
  await until(() => state().sessions[id]?.session !== undefined);
};

async function setup(steer = true) {
  daemon = new MockDaemon({ features: { sessionCollaboration: true }, runtimes: [runtime("r", steer)] });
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
afterEach(() => vi.unstubAllGlobals());

describe("进行中说话", () => {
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

  it("带引用的话不能插，排队后引用照样带上", async () => {
    await setup();
    const other = daemon.createSession("p", "r", { title: "旧任务" }).id;
    setInput(id, { text: "参考 @旧任务", mentions: [{ id: other, title: "旧任务" }] });
    void sendInput(id);
    expect(queue()).toEqual(["参考 @旧任务"]);
    finish();
    await until(() => said().length === 2);
    expect(itemsOf(daemon.sessions.get(id)!.log).at(-1)).toMatchObject({ type: "userMessage", references: [other] });
  });

  it("排队的可以马上说，也可以放回输入框，不覆盖正在写的", async () => {
    await setup();
    void say("甲", true);
    void say("乙", true);
    const [first, second] = state().outbox[id]!.items;
    sendQueuedNow(id, second!.id);
    await until(() => said().length === 2);
    expect(said()[1]).toBe("乙");
    await until(() => queue().length === 1);
    setInput(id, { text: "写到一半", mentions: [] });
    editQueued(id, first!);
    expect(state().inputs[id]?.text).toBe("甲\n写到一半");
    expect(queue()).toEqual([]);
  });
});

describe("抢跑和断线", () => {
  it("插话时这一轮刚好结束，转成新的一轮，不丢也不重复", async () => {
    await setup();
    finish();
    // 结束事件还没到，界面仍以为在进行中。
    expect(slice().activeTurnId).toBeDefined();
    void say("赶上尾巴");
    expect(state().outbox[id]?.items[0]?.sent?.type).toBe("SteerTurn");
    await until(() => said().length === 2 && slice().activeTurnId !== undefined);
    expect(said()).toEqual(["第一句", "赶上尾巴"]);
    expect(queue()).toEqual([]);
  });

  it("插话时这一轮刚好被停止，留在队列里等用户决定", async () => {
    await setup();
    finish("cancelled");
    void say("赶上尾巴");
    await until(() => state().outbox[id]?.paused === true);
    expect(queue()).toEqual(["赶上尾巴"]);
    expect(said()).toEqual(["第一句"]);
  });

  it.each(["插话", "排队的下一轮", "直接发送"])("%s已被收下但回执丢了，重连后不会再发一遍", async (how) => {
    await setup(how === "插话");
    if (how === "排队的下一轮") void say("只说一次");
    if (how !== "插话") {
      finish();
      if (how === "排队的下一轮") await until(() => activeTurn() !== undefined);
      else await until(() => slice().activeTurnId === undefined);
    }
    if (how !== "排队的下一轮") void say("只说一次");
    daemon.dropConnections();
    await until(() => state().connection.status === "reconnecting");
    expect(said()).toEqual(["第一句", "只说一次"]);
    await until(() => state().connection.status === "open" && queue().length === 0);
    await until(() => slice().activeTurnId !== undefined);
    expect(said()).toEqual(["第一句", "只说一次"]);
    expect(slice().sending).toBe(false);
  });

  it("失败后停住，用户说继续才接着发", async () => {
    await setup();
    void say("二", true);
    finish("failed");
    await until(() => state().outbox[id]?.paused === true);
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
    expect(state().inputs[id]).toBeUndefined();
    await until(() => state().inputs[id]?.text === "发不出去");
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
    expect(state().inputs[id]).toEqual({ text: "写到一半", mentions: [{ id: "x", title: "某任务" }] });

    daemon.dropConnections();
    finish();
    await connect();
    await until(() => said().length === 3);
    await until(() => queue().length === 0);
    expect(said()).toEqual(["第一句", "第二句", "之后再做"]);
  });

  it("各电脑的草稿分开存", async () => {
    await setup();
    setInput(id, { text: "本机的", mentions: [] });
    startClient(true, { id: "other", name: "MacBook", address: "" } as never);
    expect(state().inputs).toEqual({});
    startClient(true, null);
    expect(state().inputs[id]?.text).toBe("本机的");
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
});
