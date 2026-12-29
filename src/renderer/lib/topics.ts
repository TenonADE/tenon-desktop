// 总管话题的纯函数：开话题时带哪些配置，一次交回是不是最新的。
import type { PermissionMode, Runtime, SessionConfig, SessionItem, TopicResultItem } from "@tenonade/protocol";

/** 换 Agent 时只带权限，新 Agent 没有这一档就用它的默认。 */
export const carryMode = ({ capabilities }: Runtime, permissionMode: PermissionMode | undefined): SessionConfig =>
  permissionMode && capabilities.permissionModes.includes(permissionMode) ? { permissionMode } : {};

/** 同一话题最新一次交回的序号。 */
export const latestRevision = (items: SessionItem[], topicSessionId: string): number =>
  Math.max(0, ...items.map((item) => item.type === "topicResult" && item.topicSessionId === topicSessionId ? item.revision : 0));

export const isResult = (item: SessionItem, topicSessionId: string, revision: number): item is TopicResultItem =>
  item.type === "topicResult" && item.topicSessionId === topicSessionId && item.revision === revision;
