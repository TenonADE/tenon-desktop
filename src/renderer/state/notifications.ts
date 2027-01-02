import type { ActivityNotice, SessionEvent } from "@tenonade/protocol";
import { notificationFor, APPROVAL_DELAY } from "./notification-policy";
import { useWindowVisible } from "../lib/preview-pool";
import { waitsForUser } from "../lib/row-status";
import type { SessionSlice } from "./session-reducer";
import { useShell } from "./shell";
import { chatOf } from "./subagents";
import { useApp } from "./store";

const checking = new Set<string>();

function viewing(id: string) {
  const state = useApp.getState();
  return (state.selectedId === id || state.selectedId === chatOf(state, id)) && !state.page && useWindowVisible.getState() && document.hasFocus();
}

/** 订阅已经按水位排除了历史和重复帧。只看这一帧新产生的待办或轮次结果。 */
export function notifyLive(before: SessionSlice, event: SessionEvent) {
  if (event.type === "TurnEnded") return notify(before.id, { seq: event.seq });
  if ((event.type === "ItemAdded" || event.type === "ItemUpdated") && !waitsForUser(before, event.item.id)) {
    notify(before.id, { seq: event.seq, itemId: event.item.id });
  }
}

/** 建流期间只核对本次连接收到的提示。已经解决的请求和被下一轮取代的结果不再弹出。 */
export function notifyCaughtUp(id: string, notices: ActivityNotice[]) {
  const seen = new Set<number>();
  for (const notice of notices) {
    if (!seen.has(notice.seq)) notify(id, notice);
    seen.add(notice.seq);
  }
}

export const checkingApproval = () => checking.size > 0;

function notify(id: string, notice: ActivityNotice) {
  if (!useShell.getState().notifications || viewing(id)) return;
  const state = useApp.getState();
  const slice = state.sessions[id];
  if (!slice || notice.seq > slice.cursor) return;
  const item = notice.itemId !== undefined && slice.items[slice.index[notice.itemId]!];
  if (item && item.type === "approval" && waitsForUser(slice, item.id)) {
    // daemon 紧接着可能把审批交给上级，或自动批准。等这批更新到齐再确认。
    const key = JSON.stringify([id, item.id]);
    if (checking.has(key)) return;
    checking.add(key);
    setTimeout(() => {
      checking.delete(key);
      const latest = useApp.getState();
      if (latest.sessions[id]?.stream !== "live" || !useShell.getState().notifications || viewing(id)) return;
      const message = notificationFor(latest, id, notice);
      if (message) window.tenon?.notify(message);
    }, APPROVAL_DELAY);
  } else {
    const message = notificationFor(state, id, notice);
    if (message) window.tenon?.notify(message);
  }
}
