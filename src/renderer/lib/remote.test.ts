import { decodeMessage, type RemoteRuntime, type RemoteRuntimes, type Runtime, type Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { choiceKey, handoffChoices, peerName, remoteErrorHint, runtimeChoices } from "./remote";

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
    expect(runtimeChoices([local], catalog, [], false)).toEqual({ local: [expect.objectContaining({ id: "local-claude" })], remote: [], mirror: [] });
  });

  it("同名 Runtime 按 peerId 区分；只读档的不能选", () => {
    const { mirror: remote } = runtimeChoices([local], catalog, [], true);
    expect(remote.map((choice) => choice.name)).toEqual(["host-lab · codex/default", "other · codex/default"]);
    expect(new Set(remote.map((choice) => choice.id)).size).toBe(2);
    expect(remote[0]).toMatchObject({ runtimeId: "r", remote: { peerId: lab, workspaceProvider: "remote-hand" } });
    expect(remote[0]!.disabled).toBeUndefined();
    expect(remote[0]!.id).toBe(choiceKey("r", { peerId: lab, workspaceProvider: "remote-hand" }));
    expect(remote[1]).toMatchObject({ runtimeId: "r", disabled: "对方只给了只读权限" });
    expect(remote[1]!.remote).toBeUndefined();
  });

  it("有一边没启用镜像插件时可以选，但要先启用，agy 也一样；不能接工具的助手不列出", () => {
    const [entry] = catalog;
    const choice = (runtime: Partial<Runtime>) =>
      runtimeChoices([local], [{ ...entry!, workspaceProviders: [], runtime: { ...entry!.runtime, ...runtime } }], [], true).mirror[0]!;
    expect(choice({})).toMatchObject({ enablePeer: lab, detail: "要先启用 Remote hand" });
    expect(choice({}).disabled).toBeUndefined();
    expect(choice({}).remote).toBeUndefined();
    expect(choice({ harness: "agy" })).toMatchObject({ enablePeer: lab, detail: "要先启用 Remote hand" });
    expect(choice({ capabilities: { ...entry!.runtime.capabilities, sessionMcp: false } })).toBeUndefined();
  });

  it("机器名优先用配对记录，其次用设备 ID", () => {
    const peer = { type: "PeerTarget" as const, peerId: lab, deviceId: "host-lab", name: "MacBook", state: "online" as const, outboundEnabled: true };
    expect(peerName(lab, [peer], catalog)).toBe("MacBook");
    expect(peerName(other, [], catalog)).toBe("other");
    expect(peerName("XXXXXXXXXXXX", [], catalog)).toBe("XXXXXXXX");
  });

  it("交接目标去掉当前所在的 Runtime：本机时去掉本机这一个，远端时去掉同一 peer 上的这一个", () => {
    const fromLocal = handoffChoices(session, [local], catalog, [], true);
    expect(fromLocal.local).toEqual([]);
    expect(fromLocal.mirror).toHaveLength(2);
    const fromRemote = handoffChoices({ ...session, runtimeId: "r", remote: { peerId: lab, workspaceProvider: "remote-hand" } }, [local], catalog, [], true);
    expect(fromRemote.local.map((choice) => choice.runtimeId)).toEqual(["local-claude"]);
    expect(fromRemote.mirror.map((choice) => choice.name)).toEqual(["other · codex/default"]);
    expect(handoffChoices({ ...session, runtimeId: "r" }, [local], catalog, [], false)).toMatchObject({ remote: [], mirror: [] });
    // 同一个助手可以从镜像换成远程执行，已经在远程执行时不再列它。
    const direct = [{ ...catalog[0]!, remoteExecution: true, remoteExecutionEnabled: true }];
    const at = (remote: Session["remote"]) => handoffChoices({ ...session, runtimeId: "r", remote }, [local], direct, [], true).remote;
    expect(at({ peerId: lab, workspaceProvider: "remote-hand" })).toHaveLength(1);
    expect(at({ peerId: lab })).toEqual([]);
  });

  it("支持远程执行的只列一次，按开关和权限决定能不能直接选；都不支持的不列", () => {
    const [entry] = catalog;
    const listed = (patch: Partial<RemoteRuntime>) => {
      const { remote, mirror } = runtimeChoices([], [{ ...entry!, ...patch }], [], true);
      return { remote, mirror };
    };
    const on = listed({ remoteExecution: true, remoteExecutionEnabled: true });
    expect(on).toMatchObject({ remote: [{ runtimeId: "r", remote: { peerId: lab } }], mirror: [] });
    expect(on.remote[0]!.remote).toEqual({ peerId: lab });
    expect(on.remote[0]!.needsEnable).toBeUndefined();
    expect(listed({ remoteExecution: true })).toMatchObject({ remote: [{ needsEnable: true, remote: { peerId: lab }, detail: "要先开启" }], mirror: [] });
    expect(listed({})).toMatchObject({ remote: [], mirror: [{ remote: { peerId: lab, workspaceProvider: "remote-hand" } }] });
    const bare = { ...entry!.runtime, capabilities: { ...entry!.runtime.capabilities, sessionMcp: false } };
    expect(listed({ runtime: bare, workspaceProviders: [] })).toEqual({ remote: [], mirror: [] });
    // 权限不够时说明原因；协作档已经能用镜像的，仍用镜像。
    expect(listed({ remoteExecution: true, access: "read-only", workspaceProviders: [] })).toMatchObject({ remote: [{ disabled: "对方只给了只读权限" }], mirror: [] });
    expect(listed({ remoteExecution: true, access: "collaborate", workspaceProviders: [] })).toMatchObject({ remote: [{ disabled: "要对方给完全权限才能用" }], mirror: [] });
    expect(listed({ remoteExecution: true, access: "collaborate" })).toMatchObject({ remote: [], mirror: [{ remote: { workspaceProvider: "remote-hand" } }] });
  });

  it("按 daemon 的错误码给出说明，其他错误码不管", () => {
    expect(remoteErrorHint("RemoteExecutionDisabled")).toContain("还没开启");
    expect(remoteErrorHint("RemoteReadOnly")).toBe("对方只给了只读权限");
    expect(remoteErrorHint("RemoteFullAccessRequired")).toContain("完全权限");
    expect(remoteErrorHint("RemoteRuntimeUnavailable")).toContain("不再提供这个助手");
    expect(remoteErrorHint("RemotePeerOutdated")).toContain("版本较旧");
    expect(remoteErrorHint("PermissionDenied")).toBeUndefined();
  });
});
