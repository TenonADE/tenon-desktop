import type { ActivityNotice } from "@tenonade/protocol";
import type { SessionNotification } from "../../shared/bridge";
import { t } from "../i18n";
import { waitsForUser } from "../lib/row-status";
import { codexText, excerpt } from "../lib/text";
import { chatOf } from "./subagents";
import { needText, reminderOf, selectNeed, selectRowStatus, titleOf, type AppState } from "./store";

/** 只核对新收到的提示。已经解决的请求、被下一轮取代的结果和子任务的完成不弹出。 */
export function notificationFor(state: AppState, id: string, { seq, itemId }: ActivityNotice): SessionNotification | undefined {
  const slice = state.sessions[id];
  if (!slice || seq > slice.cursor) return;
  const { session, hostId, lastTurn } = slice;
  const show = (body: string) => ({ hostId, sessionId: id, seq, title: titleOf(state.sessions[chatOf(state, id)]?.session), body });
  if (itemId !== undefined) {
    if (waitsForUser(slice, itemId)) return show(needText(state, id));
    return;
  }
  if (lastTurn?.seq !== seq || slice.activeTurnId) return;
  if (selectNeed(state, id) === "error") return show(needText(state, id));
  if (lastTurn.status === "completed" && !session?.parentSessionId && !session?.delegatedFrom &&
      reminderOf(state, id) !== "later" && selectRowStatus(state, id) === "unread") {
    const reply = slice.items.findLast(item => item.type === "agentMessage" && item.text.trim());
    return show(codexText(state.hosts[hostId]?.activities?.[id]?.text ?? "") ||
      (reply?.type === "agentMessage" && excerpt(reply.text)) || t("notifications.done"));
  }
}

export const APPROVAL_DELAY = 200;
