// 远端 Run 的显示规则：其他电脑上的 Runtime 选项、机器名和交接目标。纯函数，不依赖 React。
import type { PeerAccess, PeerTarget, RemoteRuntime, RemoteTarget, Runtime, Session } from "@tenonade/protocol";
import { t } from "../i18n";
import type { MessageKey } from "../../shared/i18n";
import { runtimeDetail } from "./runtime-status";

/** 选择器里的一项。remote 省略时是本机 Runtime。 */
export interface RuntimeChoice {
  /** 选择器里的值，见 choiceKey。 */
  id: string;
  runtimeId: string;
  runtime: Runtime;
  remote?: RemoteTarget;
  name: string;
  /** 在其他电脑上时是哪一台。 */
  peerId?: string;
  detail?: string;
  /** 不可选的原因，可选时为 undefined。 */
  disabled?: string;
  /** 那台电脑支持，但还没开启。用户开启后才能用。 */
  needsEnable?: boolean;
}

/** 同名 Runtime 按 peerId 区分。 */
export const choiceKey = (runtimeId: string, remote?: RemoteTarget) =>
  remote ? ["remote", remote.peerId, runtimeId].join("\n") : runtimeId;

/** 机器名：优先用本机配对记录里的名称，其次用目标 Runtime 的设备 ID，最后用公钥前 8 位。 */
export function peerName(peerId: string, peers: PeerTarget[], remotes: RemoteRuntime[]): string {
  return peers.find((peer) => peer.peerId === peerId)?.name
    ?? remotes.find((item) => item.peerId === peerId)?.runtime.deviceId
    ?? peerId.slice(0, 8);
}

const localChoice = (runtime: Runtime): RuntimeChoice => ({
  id: runtime.id, runtimeId: runtime.id, runtime, name: `${runtime.harness}/${runtime.accountId}`, detail: runtimeDetail(runtime),
});

const remoteLabel = ({ peerId, runtime }: RemoteRuntime, remotes: RemoteRuntime[], peers: PeerTarget[]) =>
  `${peerName(peerId, peers, remotes)} · ${runtime.harness}/${runtime.accountId}`;

/** 对方给的权限不够时的原因。 */
export const accessProblem = (access: PeerAccess): string | undefined =>
  access === "full" ? undefined : t(access === "read-only" ? "remote.readOnlyOnly" : "remote.needsFull");

/** 支持远程执行的才列出，权限不够的写明原因。 */
function remoteChoices(remotes: RemoteRuntime[], peers: PeerTarget[]): RuntimeChoice[] {
  return remotes.filter((item) => item.remoteExecution).map((item) => {
    const { peerId, runtime, access, remoteExecutionEnabled } = item;
    const remote = { peerId };
    const disabled = accessProblem(access);
    return {
      id: choiceKey(runtime.id, remote), runtimeId: runtime.id, runtime, remote, name: remoteLabel(item, remotes, peers), peerId,
      ...(disabled ? { disabled } : remoteExecutionEnabled ? { detail: runtimeDetail(runtime) } : { detail: t("remote.needsEnable"), needsEnable: true }),
    };
  });
}

export interface RuntimeChoices {
  local: RuntimeChoice[];
  /** 其他电脑上的。 */
  remote: RuntimeChoice[];
}

/** 新会话可选的 Runtime。没协商到 remoteRun 时只有本机的。 */
export function runtimeChoices(runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean): RuntimeChoices {
  return { local: runtimes.map(localChoice), remote: remoteChoices(remoteRun ? remotes : [], peers) };
}

/** 交接目标：同 runtimeChoices，去掉会话当前所在的那一个。 */
export function handoffChoices(
  session: Session, runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean,
): RuntimeChoices {
  const { local, remote } = runtimeChoices(runtimes, remotes, peers, remoteRun);
  const current = choiceKey(session.runtimeId, session.remote);
  const others = (choices: RuntimeChoice[]) => choices.filter((choice) => choice.id !== current);
  return { local: others(local), remote: others(remote) };
}

/** 远程执行的两台电脑和所用的助手。 */
export interface RemotePlace {
  /** 助手所在的电脑。 */
  computer: string;
  /** 项目所在的电脑。 */
  host: string;
  name: string;
}

/** 用不了其他电脑上的助手时，daemon 给的错误码。 */
const ERRORS: Record<string, MessageKey> = {
  RemoteExecutionDisabled: "remote.disabled",
  RemoteFullAccessRequired: "remote.needsFull",
  RemoteReadOnly: "remote.readOnlyOnly",
  RemoteRuntimeUnavailable: "remote.gone",
  RemotePeerOutdated: "remote.old",
};
/** 要写明去哪台电脑处理的。前两个本机对话也会遇到，不知道 place 时不用。 */
const PLACED_ERRORS: Record<string, MessageKey> = {
  RuntimeNotInstalled: "remote.notInstalled",
  RuntimeNotLoggedIn: "remote.notLoggedIn",
  CodexRemoteCliMissing: "remote.codexCliMissing",
  CodexRemoteAuthStorageUnsupported: "remote.codexAuthStorage",
  CodexRemotePermissionUnsupported: "remote.codexPermission",
  CodexRemoteStartTimeout: "remote.codexTimeout",
  CodexRemoteFailed: "remote.codexFailed",
};
export function remoteErrorHint(code: string, place?: RemotePlace, message = ""): string | undefined {
  const key = ERRORS[code] ?? (place && PLACED_ERRORS[code]);
  // 权限设置的名称只写在消息末尾。
  return key && t(key, { ...place, reason: message, setting: message.replace(/^.* permission setting /, "") });
}
