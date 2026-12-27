// 总管话题的纯函数：开话题时带哪些配置，一次交回是不是最新的。
import { higherPermission, type DelegationPermissionMode, type PermissionMode, type Runtime, type SessionConfig, type SessionItem, type TopicResultItem } from "@tenonade/protocol";

/** 换 Agent 时只带放行方式，新 Agent 没有这一档就用它的默认。 */
export const carryMode = ({ capabilities }: Runtime, permissionMode: PermissionMode | undefined): SessionConfig =>
  permissionMode && capabilities.permissionModes.includes(permissionMode) ? { permissionMode } : {};

/** 总管提议的话题换到这个 Agent 上的配置，权限不高于主对话。没有合适的档位时返回 undefined。 */
export function proposalConfig(runtime: Runtime, parent: DelegationPermissionMode): SessionConfig | undefined {
  const { permissionModes, defaultPermissionMode = "runtime-default" } = runtime.capabilities;
  const allowed = permissionModes.filter((mode) => !higherPermission(parent, mode));
  const permissionMode = allowed.find((mode) => mode === parent) ?? allowed.toSorted((a, b) => higherPermission(a, b) ? -1 : 1).at(-1);
  if (permissionMode) return { permissionMode };
  return higherPermission(parent, defaultPermissionMode) ? undefined : {};
}

/** 同一话题最新一次交回的序号。 */
export const latestRevision = (items: SessionItem[], topicSessionId: string): number =>
  Math.max(0, ...items.map((item) => item.type === "topicResult" && item.topicSessionId === topicSessionId ? item.revision : 0));

export const isResult = (item: SessionItem, topicSessionId: string, revision: number): item is TopicResultItem =>
  item.type === "topicResult" && item.topicSessionId === topicSessionId && item.revision === revision;
