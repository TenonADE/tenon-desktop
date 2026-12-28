import type { SessionEvent } from "@tenonade/protocol";
import { t } from "../i18n";
import { waitsForUser } from "../lib/row-status";
import { excerpt } from "../lib/text";
import type { SessionSlice } from "./session-reducer";
import { useShell } from "./shell";
import { chatOf } from "./subagents";
import { needText, reminderOf, selectNeed, selectRowStatus, titleOf, useApp } from "./store";

const checking = new Set<string>();

function viewing(id: string) {
  const state = useApp.getState();
  return (state.selectedId === id || state.selectedId === chatOf(state, id)) && !state.page && document.hasFocus();
}

/** 订阅已经按水位排除了历史和重复帧。只看这一帧新产生的待办或轮次结果。 */
export function notifyLive(before: SessionSlice, event: SessionEvent) {
  if (!useShell.getState().notifications) return;
  const { id, hostId } = before;
  const state = useApp.getState();
  const slice = state.sessions[id]!;
  const { session } = slice;
  const show = (body: string) => window.tenon?.notify({ hostId, sessionId: id, title: titleOf(state.sessions[chatOf(state, id)]?.session), body });
  if (event.type === "TurnEnded") {
    if (viewing(id)) return;
    if (selectNeed(state, id) === "error") show(needText(state, id));
    else if (event.status === "completed" && !session?.parentSessionId && !session?.delegatedFrom &&
      reminderOf(state, id) !== "later" && selectRowStatus(state, id) === "unread") {
      // Domo 用侧栏第二行。普通对话没有活动短文，沿用侧栏预览的回复摘要。
      const reply = slice.items.findLast(item => item.type === "agentMessage" && item.text.trim());
      show(state.hosts[hostId]?.agentTexts[id] || (reply?.type === "agentMessage" && excerpt(reply.text)) || t("notifications.done"));
    }
    return;
  }
  if (event.type !== "ItemAdded" && event.type !== "ItemUpdated") return;
  const item = event.item;
  if (!waitsForUser(slice, item.id) || waitsForUser(before, item.id) || viewing(id)) return;
  if (item.type === "approval") {
    // daemon 紧接着可能把审批交给上级，或自动放行。等这批更新到齐再确认。
    const key = JSON.stringify([id, item.id]);
    if (checking.has(key)) return;
    checking.add(key);
    setTimeout(() => {
      checking.delete(key);
      const latest = useApp.getState();
      const current = latest.sessions[id];
      if (current?.stream === "live" && waitsForUser(current, item.id) && useShell.getState().notifications && !viewing(id)) {
        show(needText(latest, id));
      }
    }, 200);
  } else show(needText(state, id));
}
