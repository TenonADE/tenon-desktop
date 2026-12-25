import { decodeMessage, type RemoteRuntimes, type Runtime, type Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { choiceKey, handoffChoices, peerName, runtimeChoices } from "./remote";

// protocol 客户端样例里的目录：两台机器上有同名 Runtime r，只有第一台给了完全档和 remote-hand。
const catalog = (() => {
  const response = decodeMessage({
    type: "Response", requestId: "list",
    result: {
      type: "RemoteRuntimes",
      runtimes: ["NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc", "2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y"].map((peerId, index) => ({
        peerId,
        runtime: {
          type: "Runtime", id: "r", deviceId: index ? "other" : "host-lab", harness: "codex", accountId: "default", models: [],
          capabilities: {
            resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
            subSessions: true, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: true, fork: false,
            contextCompaction: false, imageInput: false, permissionModes: ["auto"],
          },
        },
        workspaceProviders: index ? [] : ["remote-hand"],
        access: index ? "read-only" : "full",
      })),
    },
  });
  return (response as { result: RemoteRuntimes }).result.runtimes;
})();
const [lab, other] = catalog.map((item) => item.peerId) as [string, string];
const local: Runtime = { ...catalog[0]!.runtime, id: "local-claude", deviceId: "a", harness: "claude" };
const session: Session = {
  type: "Session", id: "s", projectId: "p", runtimeId: "local-claude", kind: "main", readOnly: false, canDelegate: true, config: {},
};

describe("其他电脑上的 Runtime", () => {
  it("未协商 remoteRun 时只有本机选项", () => {
    expect(runtimeChoices([local], catalog, [], false)).toEqual({ local: [expect.objectContaining({ id: "local-claude" })], remote: [] });
  });

  it("同名 Runtime 按 peerId 区分；只读档的不能选", () => {
    const { remote } = runtimeChoices([local], catalog, [], true);
    expect(remote.map((choice) => choice.name)).toEqual(["host-lab · codex/default", "other · codex/default"]);
    expect(new Set(remote.map((choice) => choice.id)).size).toBe(2);
    expect(remote[0]).toMatchObject({ runtimeId: "r", remote: { peerId: lab, workspaceProvider: "remote-hand" } });
    expect(remote[0]!.disabled).toBeUndefined();
    expect(remote[0]!.id).toBe(choiceKey("r", { peerId: lab, workspaceProvider: "remote-hand" }));
    expect(remote[1]).toMatchObject({ runtimeId: "r", disabled: "对方只给了只读权限" });
    expect(remote[1]!.remote).toBeUndefined();
  });

  it("有一边没启用镜像插件时可以选，但要先启用，agy 也一样；不能接工具的助手不能选", () => {
    const [entry] = catalog;
    const choice = (runtime: Partial<Runtime>) =>
      runtimeChoices([local], [{ ...entry!, workspaceProviders: [], runtime: { ...entry!.runtime, ...runtime } }], [], true).remote[0]!;
    expect(choice({})).toMatchObject({ enablePeer: lab, detail: "要先启用 Remote hand" });
    expect(choice({}).disabled).toBeUndefined();
    expect(choice({}).remote).toBeUndefined();
    expect(choice({ harness: "agy" })).toMatchObject({ enablePeer: lab, detail: "要先启用 Remote hand" });
    const unsupported = choice({ capabilities: { ...entry!.runtime.capabilities, sessionMcp: false } });
    expect(unsupported).toMatchObject({ disabled: "这个助手暂不支持镜像" });
    expect(unsupported.enablePeer).toBeUndefined();
  });

  it("机器名优先用配对记录，其次用设备 ID", () => {
    const peer = { type: "PeerTarget" as const, peerId: lab, deviceId: "host-lab", name: "MacBook", state: "online" as const, outboundEnabled: true };
    expect(peerName(lab, [peer], catalog)).toBe("MacBook");
    expect(peerName(other, [], catalog)).toBe("other");
    expect(peerName("XXXXXXXXXXXX", [], catalog)).toBe("XXXXXXXX");
  });

  it("交接目标去掉当前所在的 Runtime：本机时去掉本机这一个，远端时去掉同一 peer 上的这一个", () => {
    const fromLocal = handoffChoices(session, undefined, [local], catalog, [], true);
    expect(fromLocal.local).toEqual([]);
    expect(fromLocal.remote).toHaveLength(2);
    const fromRemote = handoffChoices({ ...session, runtimeId: "r" }, lab, [local], catalog, [], true);
    expect(fromRemote.local.map((choice) => choice.runtimeId)).toEqual(["local-claude"]);
    expect(fromRemote.remote.map((choice) => choice.name)).toEqual(["other · codex/default"]);
    expect(handoffChoices({ ...session, runtimeId: "r" }, lab, [local], catalog, [], false).remote).toEqual([]);
  });
});
