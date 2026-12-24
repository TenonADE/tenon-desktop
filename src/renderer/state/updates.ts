// 更新的进度和结果。放在页面外，离开设置页再回来仍能看到。
import { create } from "zustand";
import type { UpdateOutcome, UpdateRequest, UpdateState } from "../../shared/bridge";
import { clearResults } from "./peer-updates";

type PeerResult = { running?: boolean; outcome?: UpdateOutcome; error?: string };

export const useUpdates = create<{
  state?: UpdateState;
  /** 只指这台电脑上的操作，其他电脑的更新互不影响。 */
  busy?: UpdateRequest;
  percent?: number;
  /** 其他电脑各自最近一次经 SSH 更新的进度和结果。 */
  peers: Record<string, PeerResult>;
}>(() => ({ peers: {} }));

/** 经 SSH 更新一台电脑的后台服务。 */
export async function runSshUpdate(id: string, target: string, version: string) {
  const set = (result: PeerResult) => useUpdates.setState(({ peers }) => ({ peers: { ...peers, [id]: result } }));
  set({ running: true });
  const { outcome, error } = await window.tenon!.updates({ action: "daemon", id, target, version });
  set({ outcome, error });
}

export async function runUpdate(request: UpdateRequest) {
  // 换了通道或重新查询后，之前的结果不再对应新的最新版本。
  if (request.action !== "app") clearResults();
  useUpdates.setState(({ peers }) => ({ busy: request, peers: Object.fromEntries(Object.entries(peers).filter(([, { running }]) => running)) }));
  try {
    const state = await window.tenon!.updates(request, request.action === "app" ? (percent) => useUpdates.setState({ percent }) : undefined);
    useUpdates.setState({ state });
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
