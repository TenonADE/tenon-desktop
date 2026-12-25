// 跨机委派的显示规则：错误提示、对端状态和委派卡片要展示的字段。纯函数，不依赖 React。
import {
  supportsRemoteDelegation, type AttentionRef, type DelegationBase, type DelegationItem, type DelegationState,
  type PeerAccess, type PeerTarget,
} from "@tenonade/protocol";
import { hasMessage, t } from "../i18n";

/** 跨机错误码的处理提示（见 protocol 的 docs/peers.md「错误与处理」）；不认识的码返回 undefined。 */
export const peerErrorHint = (code: string | undefined) => {
  const key = `peerError.${code}`;
  return hasMessage(key) ? t(key) : undefined;
};

export const accessLabel = (access: PeerAccess) => t(`peer.access.${access}`);

/** 授权档位，例如“完全权限”。 */
export const accessLevel = (access: PeerAccess) => t("peer.level", { access: accessLabel(access) });

/** 对端当前状态的说明。在线且能力齐全时返回 undefined。 */
export function peerProblem(peer: PeerTarget): string | undefined {
  switch (peer.state) {
    case "online":
      return supportsRemoteDelegation(peer.features) ? undefined : t("peer.problem.old");
    case "offline":
      return t("peer.problem.offline");
    case "connecting":
      return t("peer.problem.connecting");
    case "error":
      return peer.error === "RemoteDelegationDisabled"
        ? t("peer.problem.notGranted")
        : peerErrorHint(peer.error) ?? t("peer.problem.error", { error: peer.error ?? t("common.unknown") });
    case "disabled":
      return undefined;
  }
}

/** 待办引用只按类型计数，不含也不请求原文。 */
export function pendingSummary(pending: AttentionRef[] | undefined): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const ref of pending ?? []) {
    const key = `attention.${ref.kind}`;
    const label = t(hasMessage(key) ? key : "attention.other");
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

/** 等用户授权后才会创建。 */
export const needsGrant = ({ delegation: { state, permissionRequest } }: DelegationItem) =>
  state === "queued" && !!permissionRequest && !permissionRequest.decision;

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
    notes.push(t("delegationNote.unknown"));
  }
  if (delegation.cancelPending) notes.push(t("delegationNote.cancelPending"));
  const problem = remote && open && peer ? peerProblem(peer) : undefined;
  if (problem) notes.push(problem);
  return {
    remote,
    target: remote ? (peer?.name ?? delegation.deviceId) : undefined,
    base: shortBase(delegation.base),
    access: delegation.effectiveAccess && accessLabel(delegation.effectiveAccess),
    notes,
    pending: pendingSummary(item.pending),
    cancellable: open && !delegation.cancelPending,
    unreachable: remote && open && (peer ? peer.state !== "online" : delegation.state === "unknown"),
  };
}
