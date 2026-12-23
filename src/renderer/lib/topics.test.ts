import type { PermissionMode, Runtime, SessionConfig } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { itemsOf, MockDaemon } from "./mock/mock-daemon";
import { carryMode, latestRevision, proposalConfig } from "./topics";

const runtime = (id: string, permissionModes: PermissionMode[], defaultPermissionMode?: PermissionMode): Runtime => ({
  type: "Runtime", id, harness: id, deviceId: "d", accountId: "a", status: "ready", models: [],
  capabilities: { permissionModes, ...(defaultPermissionMode && { defaultPermissionMode }) },
} as unknown as Runtime);

describe("话题的配置", () => {
  it("换助手时只带放行方式，不支持就用它的默认", () => {
    expect(carryMode(runtime("r", ["approval-required", "auto"]), "auto")).toEqual({ permissionMode: "auto" });
    expect(carryMode(runtime("r", ["approval-required"]), "auto")).toEqual({});
  });

  it("总管提议的话题先用同一档，没有就取不高于主对话的最高一档，都高于就不能选", () => {
    expect(proposalConfig(runtime("r", ["approval-required", "auto", "full-access"]), "auto")).toEqual({ permissionMode: "auto" });
    expect(proposalConfig(runtime("r", ["approval-required", "full-access"]), "auto")).toEqual({ permissionMode: "approval-required" });
    expect(proposalConfig(runtime("r", ["full-access"], "full-access"), "auto")).toBeUndefined();
  });
});

function setup() {
  const daemon = new MockDaemon({ runtimes: [runtime("r", ["approval-required", "auto"]), runtime("full", ["full-access"], "full-access")] });
  daemon.setPlugin("super-agent", {
    type: "PluginInfo", enabled: true, peer: false, status: "running",
    manifest: { id: "super-agent", name: "Super agent", version: "0.1.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  });
  const main = daemon.createAgent("r", [], { config: { permissionMode: "auto" } }).id;
  daemon.startRun(main);
  const { id: turnId } = daemon.startTurn(main, "先理一遍", undefined, false).turn;
  daemon.append(main, { type: "ItemAdded", item: {
    type: "topicProposal", id: "p", turnId, status: "completed",
    topics: [{ id: "one", title: "一", message: "说说一", toDecide: "定一" }, { id: "two", title: "二", message: "说说二", toDecide: "定二" }],
  } });
  daemon.endTurn(main, turnId, "completed");
  const open = (topicId: string, extra: { runtimeId?: string; config?: SessionConfig } = {}) => daemon.openTopic({ sessionId: main, proposal: { itemId: "p", topicId }, ...extra });
  const proposed = () => itemsOf(daemon.sessions.get(main)!.log).flatMap((item) => item.type === "topicProposal" ? item.topics.map(({ topicSessionId }) => topicSessionId) : []);
  return { daemon, main, open, proposed };
}

describe("模拟 daemon 的话题", () => {
  it("重复开始同一项只开一个话题，换了助手也返回原来的", () => {
    const { daemon, main, open, proposed } = setup();
    const { id } = open("one");
    expect(open("one", { runtimeId: "full", config: { permissionMode: "full-access" } }).id).toBe(id);
    expect(proposed()).toEqual([id, undefined]);
    expect(daemon.sessions.get(id)!.session).toMatchObject({ topicOf: main, title: "一", canDelegate: false, config: { permissionMode: "auto" } });
  });

  it("开始失败时这一项仍未开始，再试一次成功", () => {
    const { daemon, open, proposed } = setup();
    daemon.topicFailures.set("一", "没启动成功");
    expect(() => open("one")).toThrow("没启动成功");
    expect(proposed()).toEqual([undefined, undefined]);
    const { id } = open("one");
    expect(proposed()).toEqual([id, undefined]);
  });

  it("总管提议的话题权限不能高于主对话，用户自己开的可以", () => {
    const { daemon, main, open } = setup();
    const full = { runtimeId: "full", config: { permissionMode: "full-access" as const } };
    expect(() => open("two", full)).toThrow("不能高于主对话");
    expect(daemon.openTopic({ sessionId: main, ...full }).runtimeId).toBe("full");
  });

  it("接着旧话题开新话题时可以同时归档旧的，旧话题忙时不行", () => {
    const { daemon, main } = setup();
    const old = daemon.openTopic({ sessionId: main, title: "旧" }).id;
    daemon.startRun(old);
    const { id: turnId } = daemon.startTurn(old, "聊聊", undefined, false).turn;
    expect(() => daemon.openTopic({ sessionId: main, continueFrom: old })).toThrow("旧话题还在进行中");
    daemon.endTurn(old, turnId, "completed");
    expect(daemon.openTopic({ sessionId: main, continueFrom: old, archivePrevious: true }).topicOf).toBe(main);
    expect(daemon.sessions.get(old)!.session.archived).toBe(true);
  });

  it("多次交回时两边各多一条，序号递增；主对话那条记下送达的轮次", () => {
    const { daemon, main } = setup();
    const id = daemon.openTopic({ sessionId: main, title: "发版" }).id;
    daemon.startRun(id);
    for (const conclusion of ["先发官网", "先发官网，再发安装包"]) {
      const { id: turnId } = daemon.startTurn(id, "交回", undefined, false).turn;
      daemon.submitTopic(id, turnId, { conclusion, noEvidenceReason: "只是讨论" });
      daemon.endTurn(id, turnId, "completed");
    }
    const results = (sessionId: string) => itemsOf(daemon.sessions.get(sessionId)!.log).filter((item) => item.type === "topicResult");
    expect(results(id).map(({ revision, turnId, deliveredToTurnId }) => [revision, !!turnId, deliveredToTurnId])).toEqual([[1, true, undefined], [2, true, undefined]]);
    expect(results(main).map(({ revision, turnId }) => [revision, turnId])).toEqual([[1, undefined], [2, undefined]]);
    expect(results(main).at(-1)!.deliveredToTurnId).toBeTruthy();
    expect(latestRevision(itemsOf(daemon.sessions.get(main)!.log), id)).toBe(2);
  });
});
