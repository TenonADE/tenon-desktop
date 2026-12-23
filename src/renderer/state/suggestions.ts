import { useEffect } from "react";
import { create } from "zustand";
import { clientFor } from "./connections";
import { setInput } from "./outbox";
import { sessionHost, useApp, type AppState } from "./store";

const useCurrent = create<{ sessionId?: string; turnId?: string; text?: string }>(() => ({}));

function eligible(state: AppState, id: string) {
  if (document.hidden || state.selectedId !== id || state.page) return;
  const host = sessionHost(state, id);
  const slice = state.sessions[id];
  if (!host?.features.inputSuggestions || host.connection.status !== "open" ||
      slice?.stream !== "live" || !slice.session || slice.session.readOnly || slice.session.delegatedFrom ||
      slice.activeTurnId || slice.sending || slice.lastTurn?.status !== "completed" ||
      slice.pendingRequests.length || slice.openBatch || host.outbox[id]?.items.length || host.inputs[id]) return;
  const turnId = slice.latestTurn?.id;
  if (turnId && !slice.pluginTurns[turnId]) return turnId;
}

/** 当前输入框独占一次拉取。用请求对象区分同一轮里清空、重输和重连后的不同请求。 */
export function watchSuggestion(sessionId: string): () => void {
  let pending: { turnId: string } | undefined;
  function update() {
    const state = useApp.getState();
    const turnId = eligible(state, sessionId);
    if (turnId === pending?.turnId) return;
    useCurrent.setState({}, true);
    if (!turnId) {
      pending = undefined;
      return;
    }
    const request = pending = { turnId };
    // 发送会连续清空草稿、更新队列，等这批同步修改结束再判断。
    queueMicrotask(() => {
      if (pending !== request) return;
      const { hostId } = state.sessions[sessionId]!;
      void clientFor(hostId).request({ type: "SuggestInput", sessionId, turnId }).then(({ text }) => {
        if (text && pending === request) useCurrent.setState({ sessionId, turnId, text });
      }, () => {});
    });
  }
  const unsubscribe = useApp.subscribe(update);
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    pending = undefined;
    unsubscribe();
    document.removeEventListener("visibilitychange", update);
    useCurrent.setState({}, true);
  };
}

/** 只有正在看的会话才发请求，不保存、不跨电脑共享建议。 */
export function useSuggestion(sessionId: string | null): string | undefined {
  useEffect(() => sessionId ? watchSuggestion(sessionId) : undefined, [sessionId]);
  return useCurrent((current) => current.sessionId === sessionId ? current.text : undefined);
}

/** 采纳时再核对一次，避免覆盖用户刚写的内容。 */
export function acceptSuggestion(sessionId: string): void {
  const current = useCurrent.getState();
  if (current.sessionId === sessionId && current.text && eligible(useApp.getState(), sessionId) === current.turnId) {
    setInput(sessionId, { text: current.text, mentions: [] });
  }
}
