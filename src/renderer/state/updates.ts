// 更新的进度和结果。放在页面外，离开设置页再回来仍能看到。
import { create } from "zustand";
import type { UpdateOutcome, UpdateRequest, UpdateState } from "../../shared/bridge";

type PeerResult = { outcome?: UpdateOutcome; error?: string };

export const useUpdates = create<{
  state?: UpdateState;
  busy?: UpdateRequest;
  percent?: number;
  /** 其他电脑各自最近一次更新的结果。 */
  peers: Record<string, PeerResult>;
}>(() => ({ peers: {} }));

export async function runUpdate(request: UpdateRequest) {
  const peer = request.action === "daemon" ? request.id : undefined;
  // 换了通道或重新查询后，之前的结果不再对应新的最新版本。
  useUpdates.setState(({ peers }) => ({ busy: request, peers: peer ? { ...peers, [peer]: {} } : {} }));
  try {
    const { outcome, error, ...state } = await window.tenon!.updates(request, request.action === "app" ? (percent) => useUpdates.setState({ percent }) : undefined);
    useUpdates.setState(({ peers }) => peer ? { state, peers: { ...peers, [peer]: { outcome, error } } } : { state: { ...state, error } });
  } finally {
    useUpdates.setState({ busy: undefined, percent: undefined });
  }
}

/** 更新还在进行时不重读，否则会盖掉界面上的进度。 */
export async function loadUpdates() {
  const state = await window.tenon?.updates({ action: "get" });
  if (!useUpdates.getState().busy) useUpdates.setState((old) => ({ state: state && { ...state, message: old.state?.message, error: old.state?.error } }));
}

export function setTarget(id: string, target: string) {
  useUpdates.setState(({ state }) => ({ state: state && { ...state, targets: { ...state.targets, [id]: target } } }));
}
