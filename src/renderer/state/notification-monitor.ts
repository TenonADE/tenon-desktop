// 单独打包，在 macOS 主进程按需加载。复用协议、快照和提醒规则，不挂载 React，不持有正文流。
import type { ActivityNotice } from "@tenonade/protocol";
import { LOCAL_HOST, ROUTES } from "../../shared/bridge";
import type { StartMonitor } from "../../shared/notification-monitor";
import { applyLanguage } from "../i18n";
import { OpenError } from "../lib/transport";
import { ProtocolClient } from "../lib/client";
import { chatNeeds, needsYou, taskTree } from "../lib/sidebar-groups";
import { notificationFor, APPROVAL_DELAY } from "./notification-policy";
import { emptySlice, sliceFromSnapshot } from "./session-reducer";
import { createHost, isSuperAgent, selectNeed, useApp, type AppState } from "./store";
import { chatOf } from "./subagents";

function badge(state: AppState, shown: Set<string>) {
  const order = state.sessionOrder.filter(id => shown.has(state.sessions[id]!.hostId));
  const tree = taskTree(order, Object.fromEntries(order.map(id => [id, state.sessions[id]?.session])));
  // 总管面板自己的事项不计入角标。子 Agent 的原生请求仍归所属对话。
  const rows = needsYou(tree, id => selectNeed(state, id), () => undefined);
  const owners = new Map(order.map(id => [id, chatOf(state, id)]));
  return chatNeeds(rows, owners).filter(row => row.native || !isSuperAgent(state, row.id)).length;
}

export const startMonitor: StartMonitor = (hosts, options) => {
  applyLanguage(options.language);
  const state: AppState = { ...useApp.getInitialState(), hosts: { ...useApp.getInitialState().hosts }, sessions: {} };
  const shown = new Set(hosts.filter(h => h.shown).map(h => h.id));
  const clients: ProtocolClient[] = [];
  const live = new Set<string>();
  const ready = Promise.withResolvers<boolean>();
  const pending = new Map<string, Promise<void>>();
  let retiring = false;
  let active = false;
  let stopped = false;
  let unsafe = false;

  const wake = () => {
    if (stopped || retiring || unsafe) return;
    unsafe = true;
    ready.resolve(false);
    if (active) options.wake();
  };
  function refresh() {
    if (stopped || retiring) return;
    state.now = Date.now();
    if (active) options.badge(badge(state, shown));
    // 这里只负责叫醒界面。消息仍由原队列在追平会话后用原请求 ID 发出，失败和停止仍暂停。
    for (const host of hosts) {
      if (live.has(host.id) && host.queued.some(id => state.hosts[host.id]?.activities?.[id]?.status !== "running")) return wake();
    }
    if (live.size === hosts.length) ready.resolve(true);
  }

  for (const info of hosts) {
    const hostId = info.id;
    const host = state.hosts[hostId] = { ...createHost(info), cachedAgents: info.agents, readSeq: info.readSeq };
    let generation = 0;
    async function catalog() {
      const token = ++generation;
      const { sessions, activities = [] } = await client.request({ type: "ListSessions", subscribe: true });
      if (stopped || token !== generation) return;
      for (const id of state.sessionOrder) if (state.sessions[id]?.hostId === hostId) delete state.sessions[id];
      for (const session of sessions) {
        if (state.sessions[session.id]) return wake();
        state.sessions[session.id] = { ...emptySlice(session.id, hostId), session, stream: "listed" };
      }
      state.sessionOrder = Object.keys(state.sessions);
      host.activities = Object.fromEntries(activities.map(a => [a.sessionId, a]));
      live.add(hostId);
      refresh();
    }
    async function verify(id: string, notices: ActivityNotice[]) {
      const token = client.connectionToken;
      // 自动批准和审批转交的更新往往紧随其后。等它们落定，再取一次短快照。
      if (notices.some(n => n.itemId !== undefined)) await new Promise(resolve => setTimeout(resolve, APPROVAL_DELAY));
      if (stopped || token !== client.connectionToken) return;
      const snapshot = await client.request({ type: "GetSnapshot", sessionId: id, limit: 32 });
      if (stopped || token !== client.connectionToken || snapshot.sessionId !== id) return;
      const slice = sliceFromSnapshot(snapshot, emptySlice(id, hostId));
      if (!slice.session || slice.session.archived || (state.sessions[id] && state.sessions[id]!.hostId !== hostId)) return;
      slice.stream = "live";
      const latest = { ...state, now: Date.now(), sessions: { ...state.sessions, [id]: slice } };
      for (const notice of notices) {
        const message = notificationFor(latest, id, notice);
        if (message) options.notify(message);
      }
    }
    const client = new ProtocolClient({
      hostId,
      routes: hostId === LOCAL_HOST ? undefined : ROUTES,
      open: async (handlers, route) => {
        const link = await options.open(hostId, route, handlers.onLine, handlers.onClose).catch(error => {
          throw new OpenError(String(error), options.failure(error));
        });
        if (!link) throw new OpenError("Route unavailable", "unavailable");
        return link;
      },
      onRoutes: routes => {
        if (options.routes(hostId, routes, client.route === "direct")) client.retry(true);
      },
      onStatus: status => {
        if (stopped || retiring) return;
        generation++;
        live.delete(hostId);
        host.connection = { status };
        if (client.revoked) {
          options.forget(hostId);
          return wake();
        }
        if (status !== "open") return;
        if (!client.onDemand) return wake();
        host.features = client.features;
        void catalog().catch(wake);
      },
      onListChanged: list => {
        if (!retiring && list === "sessions") void catalog().catch(wake);
      },
      onSessionsDeleted: ids => {
        if (retiring) return;
        options.forget(hostId, ids);
        for (const id of ids) if (state.sessions[id]?.hostId === hostId) delete state.sessions[id];
        state.sessionOrder = Object.keys(state.sessions);
        refresh();
      },
      onActivity: (activity, notices) => {
        if (stopped || retiring) return;
        const id = activity.sessionId;
        if (host.activities) host.activities[id] = activity;
        if (!notices?.length) return refresh();
        const key = (notice: ActivityNotice) => JSON.stringify([hostId, id, notice.itemId ?? notice.seq]);
        const fresh = notices.filter(notice => !pending.has(key(notice)));
        if (fresh.length) {
          const check = verify(id, fresh).catch(wake).finally(() => {
            for (const notice of fresh) pending.delete(key(notice));
          });
          for (const notice of fresh) pending.set(key(notice), check);
        }
        refresh();
      },
    });
    clients.push(client);
    client.start();
  }
  return {
    ready: ready.promise,
    activate() {
      if (stopped || unsafe || live.size !== hosts.length) return false;
      active = true;
      refresh();
      return true;
    },
    async drain() {
      retiring = true;
      active = false;
      await Promise.all(pending.values());
    },
    stop() {
      stopped = true;
      ready.resolve(false);
      for (const client of clients) client.stop();
    },
  };
};
