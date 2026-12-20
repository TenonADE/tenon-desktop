// 跨机委派的显示规则：错误提示、对端状态和委派卡片要展示的字段。纯函数，不依赖 React。
import {
  supportsRemoteDelegation, type AttentionRef, type DelegationBase, type DelegationItem, type DelegationState,
  type PeerAccess, type PeerTarget,
} from "@tenonade/protocol";

// 见 protocol 的 docs/peers.md「错误与处理」。
const PEER_ERROR_HINT: Record<string, string> = {
  TargetOffline: "目标机离线。恢复它的网络或 daemon 后重试",
  PeerUnsupported: "daemon 版本过旧，不支持跨机委派。请升级 daemon",
  PeerIdentityMismatch: "目标机身份与配对记录不一致。请核对设备后重新配对",
  AmbiguousDevice: "有多台同名设备。请按固定公钥选择目标机",
  RemoteDelegationDisabled: "跨机委派未开启。需要本机开启“向此机器委派”，并由目标机授权本机",
  RemoteProjectRequired: "无法推断目标项目。请指定目标机上已授权的项目",
  AmbiguousProject: "目标机上有多个匹配的项目。请指定其中一个",
  RemoteProjectMissing: "目标机没有对应项目。请先用 remote hand 同步并登记项目",
  RemoteBranchMissing: "目标机没有指定的分支。请选择已有分支或提交",
  InvalidBaseRef: "基线分支或提交格式无效",
  RemoteCommitMissing: "目标机缺少基线提交。请先推送，或允许目标机拉取后重试",
  RemoteFetchFailed: "目标机拉取基线失败。请检查它为该项目配置的 remote",
  WorkspaceUnavailable: "目标机无法创建或找到工作区。请检查目标机的磁盘与路径",
  DelegationConflict: "同一委派 ID 的参数不同。请按原参数核对，或为新任务换一个 ID",
};

/** 跨机错误码的处理提示；不认识的码返回 undefined。 */
export const peerErrorHint = (code: string | undefined) => (code ? PEER_ERROR_HINT[code] : undefined);

export const ACCESS_LABEL: Record<PeerAccess, string> = { "read-only": "只读", collaborate: "协作", full: "完全" };

export const PEER_STATE_LABEL: Record<PeerTarget["state"], string> = {
  disabled: "未开启",
  connecting: "连接中",
  online: "在线",
  offline: "离线",
  error: "连接出错",
};

/** 对端当前状态的说明。在线且能力齐全时返回 undefined。 */
export function peerProblem(peer: PeerTarget): string | undefined {
  switch (peer.state) {
    case "online":
      return supportsRemoteDelegation(peer.features) ? undefined : "目标机 daemon 版本过旧，不支持跨机委派。请升级目标机的 daemon";
    case "offline":
      return "目标机离线。恢复它的网络或 daemon 后会自动重连";
    case "connecting":
      return "正在连接目标机";
    case "error":
      return peer.error === "RemoteDelegationDisabled"
        ? "目标机尚未授权本机。请在目标机的设置里允许这台机器委派"
        : peerErrorHint(peer.error) ?? `连接目标机出错：${peer.error ?? "未知错误"}`;
    case "disabled":
      return undefined;
  }
}

const ATTENTION_LABEL: Record<string, string> = { approval: "待审批", question: "待回答", blocked: "受阻" };

/** 待办引用只按类型计数，不含也不请求原文。 */
export function pendingSummary(pending: AttentionRef[] | undefined): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const ref of pending ?? []) {
    const label = ATTENTION_LABEL[ref.kind] ?? "待处理";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count }));
}

/** 基线显示为提交短号，分支带上解析出的提交。 */
export function shortBase(base: DelegationBase | undefined): string | undefined {
  if (!base) return;
  const commit = (base.resolvedCommit ?? (base.type === "Commit" ? base.value : undefined))?.slice(0, 7);
  if (base.type === "Branch") return commit ? `${base.value}@${commit}` : base.value;
  return commit;
}

const OPEN_STATES: DelegationState[] = ["queued", "accepted", "running", "awaiting_input", "reported", "unknown"];

export interface DelegationView {
  remote: boolean;
  /** 目标机名称，未知时用设备 ID。 */
  target?: string;
  base?: string;
  access?: string;
  /** 状态说明，例如结果不明、离线、取消待确认。 */
  notes: string[];
  pending: { label: string; count: number }[];
  cancellable: boolean;
  /** 目标机当前不可达，卡片置灰。 */
  unreachable: boolean;
}

export function describeDelegation(item: DelegationItem, peer?: PeerTarget): DelegationView {
  const { delegation } = item;
  const remote = delegation.targetPeerId !== undefined;
  const open = OPEN_STATES.includes(delegation.state);
  const notes: string[] = [];
  if (delegation.state === "unknown") {
    notes.push("与目标机的连接中断，结果不明。重连后会到目标机核对，不会自动重跑");
  }
  if (delegation.cancelPending) notes.push("已请求取消，等待目标机确认");
  const problem = remote && open && peer ? peerProblem(peer) : undefined;
  if (problem) notes.push(problem);
  return {
    remote,
    target: remote ? (peer?.name ?? delegation.deviceId) : undefined,
    base: shortBase(delegation.base),
    access: delegation.effectiveAccess && ACCESS_LABEL[delegation.effectiveAccess],
    notes,
    pending: pendingSummary(item.pending),
    cancellable: open && !delegation.cancelPending,
    unreachable: remote && open && (peer ? peer.state !== "online" : delegation.state === "unknown"),
  };
}
