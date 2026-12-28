import { t } from "../i18n";
import { subagentSummary } from "../lib/overview";
import { activeAt } from "./session-reducer";
import type { AppState } from "./store";

/** 原生子 Agent 可以嵌套。只沿原生关系找所属对话，委派和话题保留自己的位置。 */
export function chatOf(state: AppState, id: string): string {
  let session = state.sessions[id]?.session;
  while (session?.kind === "subagent" && session.parentSessionId) {
    if (state.sessions[session.parentSessionId]?.hostId !== state.sessions[id]?.hostId) break;
    id = session.parentSessionId;
    session = state.sessions[id]?.session;
  }
  return id;
}

export const selectedChat = (state: AppState) => state.selectedId && chatOf(state, state.selectedId);

// 会话的原生归属创建后不变。只在目录变化时分组，避免每个侧栏行都遍历全部会话。
let order: string[] | undefined;
let byChat: Map<string, string[]>;
const none: string[] = [];
export function subagentsOf(state: AppState, id: string): string[] {
  if (order !== state.sessionOrder) {
    order = state.sessionOrder;
    byChat = new Map();
    for (const key of order) {
      if (state.sessions[key]?.session?.kind !== "subagent") continue;
      const chat = chatOf(state, key);
      if (chat === key) continue;
      const ids = byChat.get(chat);
      if (ids) ids.push(key);
      else byChat.set(chat, [key]);
    }
  }
  return byChat.get(id) ?? none;
}

/** 子 Agent 有新活动时更新上级对话的排序，不复制它的未读状态。 */
export function chatActiveAt(state: AppState, id: string): number {
  return subagentsOf(state, id).reduce((at, child) => Math.max(at, activeAt(state.sessions[child]!)), activeAt(state.sessions[id]!));
}

/** 名称保存在父对话的执行卡片上，子会话本身通常没有标题。 */
export function subagentName(state: AppState, id: string): string {
  const session = state.sessions[id]?.session;
  const parent = session?.parentSessionId && state.sessions[session.parentSessionId];
  const item = parent && session.parentItemId && parent.items[parent.index[session.parentItemId]!];
  return (item && item.type === "subagent" && (item.agentName || subagentSummary(item))) || session?.title || t("usage.subagent");
}
