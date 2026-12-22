// 远端 Run 的显示规则：其他电脑上的 Runtime 选项、机器名和交接目标。纯函数，不依赖 React。
import type { PeerTarget, RemoteRuntime, RemoteTarget, Runtime, Session } from "@tenonade/protocol";
import { t } from "../i18n";
import { accessLevel } from "./peers";
import { runtimeDetail } from "./runtime-status";

/** 选择器里的一项。remote 省略时是本机 Runtime。 */
export interface RuntimeChoice {
  /** 选择器里的值，见 choiceKey。 */
  id: string;
  runtimeId: string;
  remote?: RemoteTarget;
  name: string;
  detail?: string;
  /** 不可选的原因，可选时为 undefined。 */
  disabled?: string;
  /** 有一边没启用镜像插件，要先为这台电脑启用才能用。 */
  enablePeer?: string;
}

/** 同名 Runtime 按 peerId 区分，同一 Runtime 的不同提供者各占一项。 */
export const choiceKey = (runtimeId: string, remote?: RemoteTarget) =>
  remote ? ["remote", remote.peerId, remote.workspaceProvider, runtimeId].join("\n") : runtimeId;

/** 机器名：优先用本机配对记录里的名称，其次用目标 Runtime 的设备 ID，最后用公钥前 8 位。 */
export function peerName(peerId: string, peers: PeerTarget[], remotes: RemoteRuntime[]): string {
  return peers.find((peer) => peer.peerId === peerId)?.name
    ?? remotes.find((item) => item.peerId === peerId)?.runtime.deviceId
    ?? peerId.slice(0, 8);
}

const localChoice = (runtime: Runtime): RuntimeChoice => ({
  id: runtime.id, runtimeId: runtime.id, name: `${runtime.harness}/${runtime.accountId}`, detail: runtimeDetail(runtime),
});

/** 目录展开成选项。只读档和不支持镜像的 Runtime 也列出，但不能选。没有提供者说明有一边没启用镜像插件。 */
function remoteChoices(remotes: RemoteRuntime[], peers: PeerTarget[]): RuntimeChoice[] {
  return remotes.flatMap(({ peerId, runtime, workspaceProviders, access }): RuntimeChoice[] => {
    const name = `${peerName(peerId, peers, remotes)} · ${runtime.harness}/${runtime.accountId}`;
    const grant = accessLevel(access);
    // daemon 还没核实 agy 能否走镜像，一律不给提供者。
    const disabled = access === "read-only" ? t("remote.readOnlyOnly")
      : runtime.harness === "agy" || !runtime.capabilities.sessionMcp ? t("remote.unsupported") : undefined;
    if (disabled || workspaceProviders.length === 0) {
      return [{
        id: choiceKey(runtime.id, { peerId, workspaceProvider: "" }), runtimeId: runtime.id, name,
        ...(disabled ? { detail: grant, disabled } : { detail: t("remote.needsEnable"), enablePeer: peerId }),
      }];
    }
    return workspaceProviders.map((workspaceProvider) => {
      const remote = { peerId, workspaceProvider };
      return { id: choiceKey(runtime.id, remote), runtimeId: runtime.id, remote, name, detail: t("remote.detail", { provider: workspaceProvider, grant }) };
    });
  });
}

/** 新会话可选的 Runtime：本机的，以及协商到 remoteRun 时其他电脑上的。未协商时 remote 为空，界面不显示这一段。 */
export function runtimeChoices(
  runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean,
): { local: RuntimeChoice[]; remote: RuntimeChoice[] } {
  return { local: runtimes.map(localChoice), remote: remoteRun ? remoteChoices(remotes, peers) : [] };
}

/** 交接目标：同 runtimeChoices，去掉会话当前所在的那一个。currentPeer 为 undefined 表示当前在本机。 */
export function handoffChoices(
  session: Session, currentPeer: string | undefined, runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean,
): { local: RuntimeChoice[]; remote: RuntimeChoice[] } {
  const { local, remote } = runtimeChoices(runtimes, remotes, peers, remoteRun);
  return {
    local: currentPeer === undefined ? local.filter((choice) => choice.runtimeId !== session.runtimeId) : local,
    remote: remote.filter((choice) => !(choice.remote?.peerId === currentPeer && choice.runtimeId === session.runtimeId)),
  };
}
