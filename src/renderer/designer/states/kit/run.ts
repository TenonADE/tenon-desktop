// 正在看哪个状态、怎么换、布置得怎么样了。换状态就是重新载入，状态之间互不影响。
import { create } from "zustand";
import type { Command, CommandResult } from "@tenonade/protocol";
import type { MockDaemon } from "../../../lib/mock/mock-daemon";
import { toastManager } from "../../../components/ui/toast";
import { setPage } from "../../../state/actions";
import { useShell } from "../../../state/shell";
import { useDemo } from "../../demo";
import { mountBar } from "./bar";
import { settled } from "./dom";
import { createStage, type Stage } from "./stage";
import type { StateGroup } from "./types";
import { LIST_KEY, ownStorage, SEEN_KEY, STATE_KEY } from "./storage";

declare global {
  interface Window {
    designStates?: { list: { id: string; title: string }[]; enter(id: string): Promise<void> };
  }
}

type Host = { id: string; name: string; daemon: MockDaemon };

let groups: StateGroup[] = [];
/** 由状态页交进来。这里被 state/actions 引用，不能直接导入各区域：会循环导入，正式版的测试也会被迫加载演示数据。 */
export const registerStates = (list: StateGroup[]) => void (groups = list);
export const allStates = () => groups.flatMap(({ states }) => states);
export const currentState = () => allStates().find(({ id }) => id === globalThis.sessionStorage?.getItem(STATE_KEY));

export const useRun = /* @__PURE__ */ create<{ status: "opening" | "ready" | "failed" }>(() => ({ status: "opening" }));

// —— 看过的 ——

export const seenStates = () => new Set(JSON.parse(ownStorage().getItem(SEEN_KEY) ?? "[]") as string[]);
export const clearSeen = () => ownStorage().removeItem(SEEN_KEY);

// —— 换状态 ——

export async function enterState(id: string): Promise<void> {
  const { main = [], size, appearance } = allStates().find((state) => state.id === id)!;
  await window.tenonDesign!.prepare({ replies: main, size, appearance });
  sessionStorage.setItem(STATE_KEY, id);
  location.reload();
}

/** 前一个或后一个，到头了从另一头接着。 */
export function stepState(by: number): void {
  const states = allStates();
  const at = states.findIndex(({ id }) => id === currentState()!.id);
  void enterState(states.at((at + by) % states.length)!.id);
}

/** 回到设计师自己的数据。toList 为真时打开状态页，停在刚看的那个。 */
export async function leaveState(toList = false): Promise<void> {
  if (toList) sessionStorage.setItem(LIST_KEY, sessionStorage.getItem(STATE_KEY)!);
  await window.tenonDesign!.prepare({ replies: [] });
  sessionStorage.removeItem(STATE_KEY);
  location.reload();
}

// —— 载入后 ——

let handle: ReturnType<typeof createStage>["handle"] | undefined;

/** 模拟 daemon 处理命令前先问一下当前状态。 */
export const intercept = (daemon: MockDaemon, command: Command, next: () => CommandResult | Promise<CommandResult>) =>
  handle ? handle(daemon, command, next) : next();

/** 准备数据之前调用，返回是不是在看某个状态。 */
export function beginState(): boolean {
  const state = currentState();
  if (state) useDemo.setState({ mode: state.mode ?? "daily", ...state.switches });
  return !!state;
}

/** 数据准备好、连接之前调用。 */
export function runState(hosts: Host[]): void {
  // 给自动检查用，见 scripts/design-states.mjs。
  if (globalThis.window) window.designStates = { list: allStates().map(({ id, title }) => ({ id, title })), enter: enterState };
  const state = currentState();
  if (!state) {
    if (globalThis.sessionStorage?.getItem(LIST_KEY)) setTimeout(() => {
      useShell.setState({ settings: "states", settingsDetail: undefined });
      setPage("settings");
    });
    return;
  }
  // 提示一直留着，不然还没看清就消失了。
  const { add } = toastManager;
  toastManager.add = (toast) => add({ timeout: 0, ...toast });
  const created = createStage(hosts);
  ({ handle } = created);
  ownStorage().setItem(SEEN_KEY, JSON.stringify([...seenStates().add(state.id)]));
  mountBar();
  window.tenonDesign?.onStep(stepState);
  void play(created.stage, state);
}

async function play(stage: Stage, state: NonNullable<ReturnType<typeof currentState>>): Promise<void> {
  const finish = (status: "ready" | "failed") => {
    useRun.setState({ status });
    // 自动检查靠它知道布置完了，见 scripts/design-states.mjs。
    document.documentElement.dataset.designState = `${status}:${state.id}`;
  };
  try {
    state.setup?.(stage);
    await settled();
    await state.open?.(stage);
    await settled();
    finish("ready");
  } catch (error) {
    console.error(`没能打开状态 ${state.id}：`, error);
    finish("failed");
  }
}
