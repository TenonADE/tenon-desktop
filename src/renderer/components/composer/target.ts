import type { Runtime, SessionConfig } from "@tenonade/protocol";
import { useShallow } from "zustand/react/shallow";
import { draftHost, hostRuntime, sessionConfig, sessionHost, sessionRuntime, useApp, type AppState } from "@/state/store";

const NONE: SessionConfig = {};

function targetRuntime(state: AppState): Runtime | undefined {
  const { selectedId, draft } = state;
  if (!selectedId) return draft.runtimeId ? hostRuntime(draftHost(state), draft.runtimeId, draft.remote?.peerId) : undefined;
  const handoff = state.handoffs[selectedId];
  if (handoff) return hostRuntime(sessionHost(state, selectedId)!, handoff.runtimeId, handoff.remote?.peerId);
  const session = state.sessions[selectedId]?.session;
  return session && sessionRuntime(state, session);
}

/** 输入框当前对着的 Agent，以及下一轮要用的配置。新任务取草稿里选的，等着交接的取选好的，已有任务取它自己的。 */
export function useTarget(): { runtime: Runtime | undefined; config: SessionConfig } {
  const runtime = useApp(targetRuntime);
  const config = useApp(useShallow((state) => state.selectedId ? state.handoffs[state.selectedId]?.config ?? sessionConfig(state, state.selectedId) : state.draft.config ?? NONE));
  return { runtime, config };
}
