// 远端 Run 的显示规则：其他电脑上的 Runtime 选项、机器名和交接目标。纯函数，不依赖 React。
import type { PeerAccess, PeerTarget, RemoteRuntime, RemoteTarget, Runtime, Session } from "@tenonade/protocol";
import { t } from "../i18n";
import type { MessageKey } from "../../shared/i18n";
import { accessLevel } from "./peers";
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
  id: runtime.id, runtimeId: runtime.id, runtime, name: `${runtime.harness}/${runtime.accountId}`, detail: runtimeDetail(runtime),
});

const remoteLabel = ({ peerId, runtime }: RemoteRuntime, remotes: RemoteRuntime[], peers: PeerTarget[]) =>
  `${peerName(peerId, peers, remotes)} · ${runtime.harness}/${runtime.accountId}`;

/** 支持远程执行的不再列镜像。只有对方没给完全档、镜像又能用时，才留给镜像。 */
const isRemote = ({ remoteExecution, access, workspaceProviders }: RemoteRuntime) =>
  !!remoteExecution && (access === "full" || workspaceProviders.length === 0);

/** 对方给的权限不够时的原因。 */
export const accessProblem = (access: PeerAccess): string | undefined =>
  access === "full" ? undefined : t(access === "read-only" ? "remote.readOnlyOnly" : "remote.needsFull");

function remoteChoices(remotes: RemoteRuntime[], peers: PeerTarget[]): RuntimeChoice[] {
  return remotes.filter(isRemote).map((item) => {
    const { peerId, runtime, access, remoteExecutionEnabled } = item;
    const remote = { peerId };
    const disabled = accessProblem(access);
    return {
      id: choiceKey(runtime.id, remote), runtimeId: runtime.id, runtime, remote, name: remoteLabel(item, remotes, peers), peerId,
      ...(disabled ? { disabled } : remoteExecutionEnabled ? { detail: runtimeDetail(runtime) } : { detail: t("remote.needsEnable"), needsEnable: true }),
    };
  });
}

/** 只能用镜像的。只读档的也列出，但不能选。没有提供者说明有一边没启用镜像插件。 */
function mirrorChoices(remotes: RemoteRuntime[], peers: PeerTarget[]): RuntimeChoice[] {
  return remotes.filter((item) => !isRemote(item) && item.runtime.capabilities.sessionMcp).flatMap((item): RuntimeChoice[] => {
    const { peerId, runtime, workspaceProviders, access } = item;
    const base = { runtimeId: runtime.id, runtime, name: remoteLabel(item, remotes, peers), peerId };
    const grant = accessLevel(access);
    if (access === "read-only" || workspaceProviders.length === 0) {
      return [{
        ...base, id: choiceKey(runtime.id, { peerId, workspaceProvider: "" }),
        ...(access === "read-only" ? { detail: grant, disabled: t("remote.readOnlyOnly") } : { detail: t("mirror.needsEnable"), enablePeer: peerId }),
      }];
    }
    return workspaceProviders.map((workspaceProvider) => {
      const remote = { peerId, workspaceProvider };
      return { ...base, id: choiceKey(runtime.id, remote), remote, detail: t("mirror.detail", { provider: workspaceProvider, grant }) };
    });
  });
}

export interface RuntimeChoices {
  local: RuntimeChoice[];
  /** 其他电脑上的。 */
  remote: RuntimeChoice[];
  /** 其他电脑上只能用镜像的。 */
  mirror: RuntimeChoice[];
}

/** 新会话可选的 Runtime。没协商到 remoteRun 时只有本机的。 */
export function runtimeChoices(runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean): RuntimeChoices {
  const listed = remoteRun ? remotes : [];
  return { local: runtimes.map(localChoice), remote: remoteChoices(listed, peers), mirror: mirrorChoices(listed, peers) };
}

/** 交接目标：同 runtimeChoices，去掉会话当前所在的那一个。 */
export function handoffChoices(
  session: Session, runtimes: Runtime[], remotes: RemoteRuntime[], peers: PeerTarget[], remoteRun: boolean,
): RuntimeChoices {
  const { local, remote, mirror } = runtimeChoices(runtimes, remotes, peers, remoteRun);
  const current = choiceKey(session.runtimeId, session.remote);
  const others = (choices: RuntimeChoice[]) => choices.filter((choice) => choice.id !== current);
  return { local: others(local), remote: others(remote), mirror: others(mirror) };
}

/** 内核没有给这些情况单独的错误码，只能按原文认，认不出的照常显示原文。 */
const ERRORS: Record<string, MessageKey> = {
  "Remote execution is disabled for this Runtime": "remote.disabled",
  "Remote execution requires full access": "remote.needsFull",
  "Read-only peer": "remote.readOnlyOnly",
  "Remote execution unavailable": "remote.gone",
  "Unknown remote Runtime": "remote.gone",
  "Remote Runs unavailable": "remote.old",
};
export const remoteErrorHint = (message = ""): string | undefined => {
  const key = ERRORS[message];
  return key && t(key);
};
