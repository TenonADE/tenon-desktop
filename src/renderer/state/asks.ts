import { create } from "zustand";
import { isIncoming } from "../lib/group-timeline";
import { answeredAsk, asksOf, askState, readAnswer, type AskState } from "../lib/reply-ask";
import { sessionHost, type AppState } from "./store";

/** 卡片上没发送的选择和填写。滚出画面或切换对话会卸载卡片，所以不放在组件里。 */
export const useAskDrafts = create<Record<string, string[]>>(() => ({}));
export const askKey = (sessionId: string, itemId: string, index: number) => `${sessionId}/${itemId}/${index}`;

/** view 表示只供查看，writing 表示这条回复还没写完。 */
export type AskStatus = AskState | { type: "view" | "writing" } | { type: "sending" | "queued"; values: string[] };

/** 回复里第 index 张卡现在的样子。只有用户自己的对话能操作，派出的任务、子 Agent 和归档的只供查看。 */
export function askStatus(state: AppState, sessionId: string, itemId: string, index: number): AskStatus {
  const slice = state.sessions[sessionId];
  const at = slice?.index[itemId];
  const item = at === undefined ? undefined : slice!.items[at];
  if (!slice || at === undefined || item?.type !== "agentMessage") return { type: "view" };
  const asks = asksOf(item);
  const { session, items, pluginTurns, activeTurnId, cardSent } = slice;
  const status = askState(items, at, index, message => !isIncoming(session, items, pluginTurns, message));
  if (status.type === "answered") return status;
  const answers = (card: string | undefined, text: string) => card === itemId && answeredAsk(asks, text) === index;
  const queued = sessionHost(state, sessionId)?.outbox[sessionId]?.items.find(({ card, text }) => answers(card, text));
  if (queued) return { type: queued.sent ? "sending" : "queued", values: readAnswer(asks[index]!, queued.text)! };
  if (status.type === "skipped") return status;
  const sent = cardSent?.find(({ card, text }) => answers(card, text));
  if (sent) return { type: "sending", values: readAnswer(asks[index]!, sent.text)! };
  if (!session || session.readOnly || session.parentSessionId || session.topicOf || session.delegatedFrom || session.archived) return { type: "view" };
  return { type: item.status === "running" && activeTurnId === item.turnId ? "writing" : "open" };
}
