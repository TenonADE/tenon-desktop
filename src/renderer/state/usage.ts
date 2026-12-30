// 正在看的任务的用量记录和总管的上下文状态。记录以 daemon 保存的为准，实时事件只用来触发读取。
import type { ContextStatus, UsageRecord } from "@tenonade/protocol";
import { create } from "zustand";
import { toastError } from "../components/ui/toast";
import { t } from "../i18n";
import { coalesce } from "../lib/coalesce";
import { superAgent } from "../lib/plugins";
import { KEPT_REQUESTS } from "../lib/usage";
import { errorCode, errorText } from "./actions";
import { clientFor, connections } from "./connections";
import { sessionHost, sessionPlace, updateHost, useApp, type AppState } from "./store";

interface UsageState {
  /** 每个任务的模型请求，从新到旧。 */
  records: Record<string, UsageRecord[]>;
  context: Record<string, ContextStatus>;
  refreshing: Record<string, boolean>;
}

export const useUsageState = create<UsageState>(() => ({ records: {}, context: {}, refreshing: {} }));

/** 会话被永久删除后清理其缓存的用量和上下文状态。 */
export function dropUsageSessions(ids: Set<string>): void {
  useUsageState.setState(({ records, context, refreshing }) => {
    let changed = false;
    const nextRecords = { ...records };
    const nextContext = { ...context };
    const nextRefreshing = { ...refreshing };
    for (const id of ids) {
      if (id in nextRecords) { delete nextRecords[id]; changed = true; }
      if (id in nextContext) { delete nextContext[id]; changed = true; }
      if (id in nextRefreshing) { delete nextRefreshing[id]; changed = true; }
      loaders.delete(`records:${id}`);
      loaders.delete(`context:${id}`);
    }
    return changed ? { records: nextRecords, context: nextContext, refreshing: nextRefreshing } : {};
  });
}

const same = (a: UsageRecord, b: UsageRecord) => JSON.stringify(a) === JSON.stringify(b);

/** 从最新一页往回读，遇到已有的最新一条就接上。 */
async function loadRecords(sessionId: string): Promise<void> {
  const client = clientFor(useApp.getState().sessions[sessionId]!.hostId);
  const known = useUsageState.getState().records[sessionId] ?? [];
  const fresh: UsageRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.request({ type: "ListUsageRequests", sessionId, limit: known.length ? 50 : 500, ...(cursor && { cursor }) });
    const at = known.length ? page.requests.findIndex((record) => same(record, known[0]!)) : -1;
    // 命中缓存头时若这一页已经到底，就能直接核实全库裁剪后的实际长度。
    if (at >= 0 && (page.nextCursor || page.requests.length - at === known.length)) {
      fresh.push(...page.requests.slice(0, at), ...known);
      break;
    }
    fresh.push(...page.requests);
    cursor = page.nextCursor;
  } while (cursor);
  // daemon 已删掉更早的记录，接上的旧缓存也要去掉。
  const current = useApp.getState().sessions[sessionId];
  if (!current || current.hostId !== client.hostId || connections.get(client.hostId)?.client !== client) return;
  if (fresh.length === known.length && fresh[0] === known[0]) return;
  useUsageState.setState(({ records }) => ({ records: { ...records, [sessionId]: fresh.slice(0, KEPT_REQUESTS) } }));
  connections.get(client.hostId)?.cache.schedule(sessionId);
}

async function loadContext(sessionId: string): Promise<void> {
  const client = clientFor(useApp.getState().sessions[sessionId]!.hostId);
  const status = await client.request({ type: "GetContextStatus", sessionId });
  if (useApp.getState().sessions[sessionId]?.hostId !== client.hostId || connections.get(client.hostId)?.client !== client) return;
  useUsageState.setState(({ context }) => ({ context: { ...context, [sessionId]: status } }));
}

const loaders = new Map<string, () => Promise<void>>();

/** 连续到达的用量更新合并成一次读取。 */
function reload(kind: "records" | "context", sessionId: string): void {
  const key = `${kind}:${sessionId}`;
  let load = loaders.get(key);
  if (!load) loaders.set(key, load = coalesce(() => (kind === "records" ? loadRecords : loadContext)(sessionId)));
  // 断线时失败，重连后会再读。
  load().catch((error) => console.warn(`读取 ${sessionId} 的用量失败`, error));
}

const live = (state: AppState, id: string) => state.sessions[id]?.stream === "live";
export const hasUsageHistory = (state: AppState, id: string) => !!sessionHost(state, id)?.features.usageHistory;
export const canRefreshContext = (state: AppState, id: string) => {
  const host = sessionHost(state, id);
  // 插件停用后任务仍归在总管下，但 daemon 不再允许整理。
  return !!host?.features.contextRefresh &&
    !!superAgent(state.sessions[id]?.session?.plugins, host.plugins.filter((plugin) => plugin.enabled));
};

const NO_RECORDS: UsageRecord[] = [];

export function useRecords(id: string): UsageRecord[] {
  const supported = useApp((state) => hasUsageHistory(state, id));
  const records = useUsageState((state) => state.records[id]);
  const cached = useApp(state => sessionHost(state, id)?.catalog === "cached");
  return (supported || cached) && records ? records : NO_RECORDS;
}

/** 打开任务、重连、有新用量、一轮开始或结束、换过原生会话时重新读取。返回停止监听的函数。 */
export function watchUsage(id: string): () => void {
  let before: unknown[] = [];
  function update() {
    const state = useApp.getState();
    const { usage, activeTurnId, nativeSessionId } = state.sessions[id] ?? {};
    const history = live(state, id) && hasUsageHistory(state, id);
    const context = live(state, id) && canRefreshContext(state, id);
    const now = [history, context, usage, activeTurnId, nativeSessionId];
    if (now.every((value, at) => value === before[at])) return;
    before = now;
    if (history) reload("records", id);
    if (context) reload("context", id);
  }
  update();
  return useApp.subscribe(update);
}

/** 总管现在不能整理对话的原因，可以整理时返回 undefined。 */
export function refreshBlocked(state: AppState, id: string): string | undefined {
  const slice = state.sessions[id];
  if (!live(state, id) || !slice) return t("context.offline");
  if (slice.activeTurnId || slice.sending) return t("context.replying");
  if (slice.pendingRequests.length > 0) return t("context.waiting");
  if (slice.items.some((item) => item.type === "subagent" && (item.status === "running" || item.status === "pending"))) return t("context.subagent");
}

export async function refreshContext(sessionId: string): Promise<void> {
  const mark = (on: boolean) => useUsageState.setState(({ refreshing }) => ({ refreshing: { ...refreshing, [sessionId]: on } }));
  mark(true);
  try {
    await clientFor(useApp.getState().sessions[sessionId]!.hostId).request({ type: "RefreshContext", sessionId });
  } catch (error) {
    toastError(t("context.failed"), errorCode(error) === "SessionBusy" ? t("context.busy") : errorText(error, sessionPlace(useApp.getState(), sessionId)));
  } finally {
    mark(false);
  }
}

export async function getContextSettings(hostId: string): Promise<void> {
  const { autoRefreshPercent } = await clientFor(hostId).request({ type: "GetContextSettings" });
  updateHost(hostId, { autoRefreshPercent });
}

export async function setContextSettings(hostId: string, percent: number): Promise<void> {
  const { autoRefreshPercent } = await clientFor(hostId).request({ type: "SetContextSettings", autoRefreshPercent: percent });
  updateHost(hostId, { autoRefreshPercent });
}
