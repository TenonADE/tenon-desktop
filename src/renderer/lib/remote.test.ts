import { decodeMessage, type RemoteRuntime, type RemoteRuntimes, type Runtime, type Session } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { choiceKey, handoffChoices, peerName, remoteErrorHint, runtimeChoices } from "./remote";

// protocol 客户端样例里的目录：两台机器上有同名 Runtime r，都支持远程执行，第一台给了完全档并已开启，第二台只给只读档。
const catalog = (() => {
  const response = decodeMessage({
    type: "Response", requestId: "list",
    result: {
      type: "RemoteRuntimes",
      runtimes: ["NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc", "2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y"].map((peerId, index) => ({
        peerId, name: index ? "书房电脑" : "MacBook",
        runtime: {
          type: "Runtime", id: "r", deviceId: index ? "other" : "host-lab", harness: "codex", accountId: "default", models: [],
          capabilities: {
            resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
            subSessions: true, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: true, fork: false,
            contextCompaction: false, imageInput: false, permissionModes: ["auto"],
          },
        },
        access: index ? "read-only" : "full",
        remoteExecution: true,
        remoteExecutionEnabled: !index,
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
    expect(remote.map((choice) => choice.name)).toEqual(["MacBook · codex/default", "书房电脑 · codex/default"]);
    expect(new Set(remote.map((choice) => choice.id)).size).toBe(2);
    expect(remote[0]).toMatchObject({ runtimeId: "r", remote: { peerId: lab } });
    expect(remote[0]!.disabled).toBeUndefined();
    expect(remote[0]!.id).toBe(choiceKey("r", { peerId: lab }));
    expect(remote[1]).toMatchObject({ runtimeId: "r", disabled: "对方只给了只读权限" });
  });

  it("机器名优先用配对记录，其次用目录里的名称，不显示设备 ID", () => {
    const peer = { type: "PeerTarget" as const, peerId: lab, deviceId: "host-lab", name: "实验机", state: "online" as const, outboundEnabled: true };
    expect(peerName(lab, [peer], catalog)).toBe("实验机");
    expect(peerName(other, [], catalog)).toBe("书房电脑");
    expect(peerName("XXXXXXXXXXXX", [], catalog)).toBe("XXXXXXXX");
  });

  it("交接目标去掉当前所在的 Runtime：本机时去掉本机这一个，远端时去掉同一 peer 上的这一个", () => {
    const fromLocal = handoffChoices(session, [local], catalog, [], true);
    expect(fromLocal.local).toEqual([]);
    expect(fromLocal.remote).toHaveLength(2);
    const fromRemote = handoffChoices({ ...session, runtimeId: "r", remote: { peerId: lab } }, [local], catalog, [], true);
    expect(fromRemote.local.map((choice) => choice.runtimeId)).toEqual(["local-claude"]);
    expect(fromRemote.remote.map((choice) => choice.name)).toEqual(["书房电脑 · codex/default"]);
    expect(handoffChoices({ ...session, runtimeId: "r" }, [local], catalog, [], false)).toMatchObject({ remote: [] });
  });

  it("只列支持远程执行的，按开关和权限决定能不能直接选", () => {
    const listed = (patch: Partial<RemoteRuntime>) => runtimeChoices([], [{ ...catalog[0]!, ...patch }], [], true).remote;
    const [on] = listed({});
    expect(on!.remote).toEqual({ peerId: lab });
    expect(on!.needsEnable).toBeUndefined();
    expect(listed({ remoteExecutionEnabled: false })).toMatchObject([{ needsEnable: true, remote: { peerId: lab }, detail: "要先开启" }]);
    expect(listed({ remoteExecution: false })).toEqual([]);
    // 权限不够时说明原因。
    expect(listed({ access: "read-only" })).toMatchObject([{ disabled: "对方只给了只读权限" }]);
    expect(listed({ access: "collaborate" })).toMatchObject([{ disabled: "要对方给完全权限才能用" }]);
  });

  it("按 daemon 的错误码给出说明，其他错误码不管", () => {
    expect(remoteErrorHint("RemoteExecutionDisabled")).toContain("还没开启");
    expect(remoteErrorHint("RemoteReadOnly")).toBe("对方只给了只读权限");
    expect(remoteErrorHint("RemoteFullAccessRequired")).toContain("完全权限");
    expect(remoteErrorHint("RemoteRuntimeUnavailable")).toContain("不再提供这个 Agent");
    expect(remoteErrorHint("RemotePeerOutdated")).toContain("版本较旧");
    expect(remoteErrorHint("PermissionDenied")).toBeUndefined();
  });

  it("没登录、没安装和 Codex 远程执行的错误写明去哪台电脑处理，本机对话不用", () => {
    const place = { computer: "MacBook", host: "studio", name: "Codex" };
    expect(remoteErrorHint("RuntimeNotLoggedIn", place)).toContain("请到 MacBook 上登录 Codex");
    expect(remoteErrorHint("RuntimeNotInstalled", place)).toContain("请到 MacBook 上安装并登录 Codex");
    expect(remoteErrorHint("RuntimeNotLoggedIn")).toBeUndefined();
    expect(remoteErrorHint("RuntimeNotInstalled")).toBeUndefined();
    expect(remoteErrorHint("CodexRemoteCliMissing", place)).toContain("请在 studio 上安装 Codex");
    expect(remoteErrorHint("CodexRemoteAuthStorageUnsupported", place)).toContain("请在 MacBook 的 Codex 配置文件 config.toml 里加上 cli_auth_credentials_store = \"file\"");
    expect(remoteErrorHint("CodexRemotePermissionUnsupported", place, "Cannot reproduce the project computer's Codex permission setting sandbox.type"))
      .toContain("studio 上的 Codex 权限设置“sandbox.type”");
    expect(remoteErrorHint("CodexRemoteStartTimeout", place)).toContain("studio 和 MacBook 之间的连接");
    expect(remoteErrorHint("CodexRemoteFailed", place, "stream closed")).toMatch(/MacBook 上的 Codex 处理 studio 上的项目.*原因：stream closed$/);
  });
});
