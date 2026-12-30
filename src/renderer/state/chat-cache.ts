import { decodeEntity, decodeItem, decodeMessage, type ActivitySummary, type Project, type Runtime, type Session, type SessionItem, type UsageRecord } from "@tenonade/protocol";
import { cacheFile, readCache, writeCache } from "../lib/content-cache";
import { connections } from "./connections";
import { emptySlice, type SessionSlice } from "./session-reducer";
import { isSuperAgent, updateSlice, useApp } from "./store";
import { useUsageState } from "./usage";

export interface ReadingPosition {
  key: string;
  offset: number;
}

interface Catalog {
  projects: Project[];
  sessions: Session[];
  activities?: Record<string, ActivitySummary>;
  agents: string[];
  runtimes: Runtime[];
  positions: Record<string, ReadingPosition>;
  ordinary: boolean;
}

interface SavedChat {
  slice: Omit<SessionSlice, "session" | "index" | "sending" | "stream">;
  records?: UsageRecord[];
  ordinary: boolean;
}

/** 附件只留协议引用。内嵌图片、密文回答和送达中的密文不写盘。 */
function cacheItem(item: SessionItem): SessionItem {
  if (item.type === "tool" && item.content.some(part => part.type === "ref" && /^data:/i.test(part.uri))) {
    return { ...item, content: item.content.filter(part => part.type !== "ref" || !/^data:/i.test(part.uri)) };
  }
  if (item.type === "question" && item.secret) {
    const { answer: _answer, submission, ...question } = item;
    return submission ? { ...question, submission: {} } : question;
  }
  return item;
}

const dictionary = (value: unknown) => !!value && typeof value === "object" && !Array.isArray(value);

/** 目录和正文分开读。启动只取目录，切到某一条时才读它的历史。 */
export class ChatCache {
  readonly enabled = !!globalThis.window?.tenon?.cache;
  private stopped = false;
  private restoring = new Set<string>();
  private tried = new Set<string>();
  private dirty = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private listed?: Set<string>;
  private offline?: Catalog;
  positions: Record<string, ReadingPosition> = {};

  constructor(private readonly hostId: string) {}

  setPosition(id: string, position?: ReadingPosition) {
    if (position) this.positions[id] = position;
    else delete this.positions[id];
    this.schedule();
  }

  async catalog() {
    if (!this.enabled) return;
    const saved = await readCache<Catalog>(this.hostId, "list");
    if (!saved || this.stopped) return;
    try {
      if (!saved.sessions.every(item => decodeEntity(item)?.type === "Session") ||
          !saved.projects.every(item => decodeEntity(item)?.type === "Project") ||
          !saved.runtimes.every(item => decodeEntity(item)?.type === "Runtime") || !Array.isArray(saved.agents) ||
          !dictionary(saved.positions) || !Object.values(saved.positions).every(p => typeof p.key === "string" && Number.isFinite(p.offset)) ||
          !Object.entries(saved.activities ?? {}).every(([id, activity]) => id === activity.sessionId &&
            decodeMessage({ type: "ActivityUpdated", activity })?.type === "ActivityUpdated")) return;
      this.positions = { ...saved.positions, ...this.positions };
      if (!this.listed) this.offline = saved;
      return saved;
    } catch {
      return;
    }
  }

  /** 同一个会话只从磁盘恢复一次。读完时沿用刚收到的会话属性，不覆盖较新的事件。 */
  restore(id: string, ready: () => void) {
    if (!this.enabled || this.stopped || this.tried.has(id)) return false;
    if (this.restoring.has(id)) return true;
    this.restoring.add(id);
    void this.read(id).finally(() => {
      this.restoring.delete(id);
      this.tried.add(id);
      if (!this.stopped && useApp.getState().sessions[id]?.hostId === this.hostId) ready();
    });
    return true;
  }

  private async read(id: string) {
    const saved = await readCache<SavedChat>(this.hostId, { sessionId: id });
    const state = useApp.getState();
    const host = state.hosts[this.hostId];
    const current = state.sessions[id];
    if (this.stopped || !this.restoring.has(id) || !host || !saved || current?.hostId !== this.hostId ||
        current.cursor || saved.ordinary !== (host.relayTier === "ordinary")) return;
    const { slice, records } = saved;
    try {
      if (slice.id !== id || slice.hostId !== this.hostId || !Number.isSafeInteger(slice.cursor) || slice.cursor <= 0 ||
          typeof slice.runStarted !== "boolean" || !slice.items.every(item => decodeItem(item)) ||
          ![slice.turnTimes, slice.turnEnds, slice.pluginTurns, slice.runPeers, slice.placeChanges, slice.decidedAt].every(dictionary) ||
          !Array.isArray(slice.pendingRequests) || (slice.lastTurn && !(slice.lastTurn.seq <= slice.cursor))) return;
    } catch {
      return;
    }
    const index = Object.fromEntries(slice.items.map((item, i) => [item.id, i]));
    if (Object.keys(index).length !== slice.items.length || slice.pendingRequests.some(key => !Object.hasOwn(index, key)) ||
        (slice.openBatch && !Object.hasOwn(index, slice.openBatch)) || (slice.before && !Object.hasOwn(index, slice.before))) return;
    updateSlice(id, now => ({ ...emptySlice(id, this.hostId), ...slice, index, session: now.session, sending: now.sending, stream: "listed" }));
    if (Array.isArray(records) && records.length && records.every(r => r?.sessionId === id && Number.isFinite(r.request?.at))) {
      useUsageState.setState(usage => ({ records: { ...usage.records, [id]: records } }));
    }
  }

  /** 只在收到这台电脑的权威列表后淘汰已归档、删除或移出项目的内容。 */
  reconcile(ids: string[]) {
    if (!this.enabled || this.stopped) return;
    const keep = new Set(ids);
    this.offline = undefined;
    if (!this.listed || [...this.listed].some(id => !keep.has(id))) {
      for (const id of Object.keys(this.positions)) if (!keep.has(id)) delete this.positions[id];
      for (const id of this.restoring) if (!keep.has(id)) this.restoring.delete(id);
      void cacheFile({ hostId: this.hostId, keep: ids });
    }
    this.listed = keep;
    this.schedule();
  }

  /** 流式输出合并写。轮次结束、翻页和关窗时立即保存。空键代表目录。 */
  schedule(id = "", immediate = false) {
    if (!this.enabled || this.stopped) return;
    this.dirty.add(id);
    if (immediate) return this.flush();
    this.timer ??= setTimeout(() => this.flush(), 1500);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const state = useApp.getState();
    const host = state.hosts[this.hostId];
    if (host?.catalog === "cached" && this.dirty.has("") && this.offline && !this.stopped) {
      void writeCache(this.hostId, "list", { ...this.offline, positions: this.positions });
    }
    if (host?.catalog === "current" && !this.stopped) {
      for (const id of this.dirty) {
        if (!id) {
          if (!host.projectsLoaded) continue;
          const sessions = state.sessionOrder.flatMap(key => {
            const slice = state.sessions[key];
            return slice?.hostId === this.hostId && slice.session && !slice.session.archived ? [slice.session] : [];
          });
          void writeCache(this.hostId, "list", {
            projects: host.projects, sessions, activities: host.activities, runtimes: host.runtimes,
            agents: sessions.filter(s => isSuperAgent(state, s.id)).map(s => s.id),
            positions: this.positions, ordinary: host.relayTier === "ordinary",
          } satisfies Catalog);
          continue;
        }
        const current = state.sessions[id];
        if (!current?.cursor || current.hostId !== this.hostId || !current.session || current.session.archived || !state.sessionOrder.includes(id)) continue;
        // 时间线与游标必须是同一次写入。索引重建，审批状态、发送中的请求不能从缓存生效。
        const { session: _session, index: _index, sending: _sending, stream: _stream, loadError: _loadError,
          loadingHistory: _loading, historyFailed: _failed, ...slice } = current;
        const records = useUsageState.getState().records[id];
        void writeCache(this.hostId, { sessionId: id }, {
          slice: { ...slice, items: slice.items.map(cacheItem) }, records, ordinary: host.relayTier === "ordinary",
        } satisfies SavedChat);
      }
    }
    this.dirty.clear();
  }

  stop(forget = false) {
    if (forget) void cacheFile({ hostId: this.hostId, forget: true });
    else this.flush();
    this.stopped = true;
    clearTimeout(this.timer);
  }
}

export function flushChats() {
  for (const { cache } of connections.values()) cache.flush();
}
