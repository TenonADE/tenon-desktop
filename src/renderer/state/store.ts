// 全局状态。会话按 id 分片存放，每个会话只在自己的事件到达时换新对象，选择器取得越窄越少重渲染。
import type { Project, Runtime } from "@tenonade/protocol";
import { create } from "zustand";
import type { HostInfo } from "../../shared/bridge";
import type { ConnectionStatus } from "../lib/client";
import { rowFacts, deriveRowStatus, type RowStatus } from "../lib/row-status";
import { emptySlice, type SessionSlice } from "./session-reducer";

function readKey(host: HostInfo | null) {
  return host ? "tenon:read-seq:" + host.id : "tenon:read-seq";
}

export function loadReadSeq(host: HostInfo | null): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(readKey(host)) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

export interface AppState {
  mock: boolean;
  host: HostInfo | null;
  localPort?: number;
  connection: { status: ConnectionStatus; detail?: string };
  projects: Project[];
  runtimes: Runtime[];
  sessionOrder: string[];
  sessions: Record<string, SessionSlice>;
  /** null 表示新会话草稿。 */
  selectedId: string | null;
  draft: { projectId?: string; runtimeId?: string };
  /** 每个会话用户上次看过时的 cursor，用来判断未读。 */
  readSeq: Record<string, number>;
  /** 全局委派工具注入开关，打开设置时读取。 */
  globalDelegationTools?: boolean;
  settingsOpen: boolean;
}

export const useApp = create<AppState>(() => ({
  mock: false,
  host: null,
  localPort: undefined,
  connection: { status: "connecting" },
  projects: [],
  runtimes: [],
  sessionOrder: [],
  sessions: {},
  selectedId: null,
  draft: {},
  readSeq: {},
  globalDelegationTools: undefined,
  settingsOpen: false,
}));

/** 省略项目创建的会话落在 daemon 分配的临时工作区里。 */
export const isScratch = (project: Project | undefined) => project?.kind === "scratch";

export function updateSlice(id: string, change: (slice: SessionSlice) => SessionSlice): void {
  useApp.setState((state) => ({
    sessions: { ...state.sessions, [id]: change(state.sessions[id] ?? emptySlice(id)) },
  }));
}

export function markRead(id: string): void {
  const cursor = useApp.getState().sessions[id]?.cursor ?? 0;
  if ((useApp.getState().readSeq[id] ?? -1) >= cursor) return;
  useApp.setState((state) => {
    const readSeq = { ...state.readSeq, [id]: cursor };
    localStorage.setItem(readKey(state.host), JSON.stringify(readSeq));
    return { readSeq };
  });
}

// —— 选择器 ——

export const useSlice = <T,>(id: string, pick: (slice: SessionSlice) => T): T | undefined =>
  useApp((state) => {
    const slice = state.sessions[id];
    return slice ? pick(slice) : undefined;
  });

export function selectRowStatus(state: AppState, id: string): RowStatus {
  const slice = state.sessions[id];
  if (!slice) return "starting";
  return deriveRowStatus(rowFacts(slice, state.readSeq[id] ?? 0));
}

export function runtimeLabel(runtimes: Runtime[], id: string | undefined): string {
  const runtime = runtimes.find((item) => item.id === id);
  return runtime ? runtime.harness.charAt(0).toUpperCase() + runtime.harness.slice(1) : (id ?? "未选择");
}
