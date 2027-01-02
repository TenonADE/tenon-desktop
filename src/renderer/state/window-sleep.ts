import type { DesktopBridge } from "../../shared/bridge";
import type { WatchHost } from "../../shared/notification-monitor";
import { useWindowVisible } from "../lib/preview-pool";
import { useProposals } from "./actions";
import { useInstalls } from "./agent-setup";
import { useAskDrafts } from "./asks";
import { useFeedback } from "./feedback";
import { activeComponent } from "./peer-updates";
import { useUpdates } from "./updates";
import { connections } from "./connections";
import { flushChats } from "./chat-cache";
import { useNavigation } from "./navigation";
import { checkingApproval } from "./notifications";
import { useOnboarding } from "./onboarding";
import { flushInputs } from "./outbox";
import { livePanels, usePanels } from "./panels";
import { shownHostIds, useShell } from "./shell";
import { isSuperAgent, uploads, useApp } from "./store";
import { useWorkbench } from "./workbench";

/** 只带走可恢复的界面位置。草稿、队列、面板和阅读位置仍走原来的存储。 */
function remember() {
  const { draft, nextConfig, requestId, page } = useApp.getState();
  const { expanded, foot, pageHosts, settings, settingsHost, settingsDetail } = useShell.getState();
  const { badges, pages, maximized, panelFirst } = usePanels.getState();
  return JSON.stringify({
    app: { draft, nextConfig, requestId, page }, navigation: useNavigation.getState(),
    shell: { expanded, foot, pageHosts, settings, settingsHost, settingsDetail },
    panels: { badges, pages, maximized, panelFirst },
    asks: useAskDrafts.getState(), proposals: useProposals.getState(),
  });
}

export function restoreWindow(saved?: string) {
  if (!saved) return;
  const { app, shell, panels, navigation, asks, proposals } = JSON.parse(saved);
  useAskDrafts.setState(asks, true);
  useProposals.setState(proposals, true);
  useShell.setState(shell);
  usePanels.setState(panels);
  useNavigation.setState(navigation);
  const restore = () => {
    if (!useApp.getState().hosts[app.draft.hostId]) return false;
    useApp.setState(app);
    return true;
  };
  if (!restore()) {
    const stop = useApp.subscribe(() => {
      if (!useApp.getState().hosts[app.draft.hostId]) return;
      stop();
      restore();
    });
  }
}

function plan(): WatchHost[] | undefined {
  const state = useApp.getState();
  const shown = shownHostIds(state.hosts);
  const all: WatchHost[] = [];
  const updates = useUpdates.getState();
  if (updates.busy || Object.values(updates.peers).some(peer => peer.running) ||
      Object.values(useInstalls.getState()).some(install => install && install.phase !== "failed") ||
      Object.values(useProposals.getState()).some(choice => choice.starting) ||
      Object.keys(uploads.getState()).length || checkingApproval() || useWorkbench.getState().queue.length ||
      Object.values(state.sessions).some(s => s.sending) || Object.keys(state.handoffs).length) return;
  for (const host of Object.values(state.hosts)) {
    const { id, name, readSeq } = host;
    const link = connections.get(id);
    if (activeComponent(host.updates) || host.updates.asking || !link?.client.onDemand || host.connection.status !== "open" || host.catalog !== "current" ||
        link.client.pendingRequests || link.inFlight.size || link.notices.size) return;
    const queued: string[] = [];
    for (const [key, box] of Object.entries(host.outbox)) {
      if (box.items.some(item => item.sent)) return;
      if (box.paused || !box.items.length) continue;
      const slice = state.sessions[key];
      if (!slice?.activeTurnId || slice.stream !== "live" || host.activities?.[key]?.status !== "running") return;
      queued.push(key);
    }
    const agents = state.sessionOrder.filter(key => state.sessions[key]?.hostId === id && isSuperAgent(state, key));
    all.push({ id, name, readSeq, queued, agents, shown: shown.includes(id) });
  }
  return all;
}

export function watchClose(bridge: DesktopBridge) {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let preparing = false;
  function retry(delay = 300) {
    if (!generation || preparing || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void prepare(generation);
    }, delay);
  }
  function blocked() {
    const { page, draft, connectHost, artifactSelection, todoSelection, selectedId, sessionOrder } = useApp.getState();
    const feedback = useFeedback.getState();
    const shell = useShell.getState();
    return useWindowVisible.getState() || !shell.notifications || useOnboarding.getState().mode ||
      feedback.open || feedback.text || feedback.contact || feedback.files.length || feedback.sending || feedback.partial ||
      (selectedId && !sessionOrder.includes(selectedId)) || (page && page !== "workbench") || connectHost || artifactSelection || todoSelection || draft.topic ||
      livePanels.size || Object.values(usePanels.getState().targets).some(list => list.length) ||
      shell.editing || shell.palette || shell.history || shell.addingHost || shell.naming ||
      document.querySelector('[data-keep-window], iframe:not([inert]), [role="dialog"], [role="alertdialog"], input[type="password"]');
  }
  async function prepare(id: number) {
    if (!id) return;
    if (blocked()) {
      generation = 0;
      return;
    }
    const hosts = plan();
    if (!hosts) {
      // 在途命令和审批防抖结束时不一定更新 store。只在它们仍在收尾时补看一次。
      if (checkingApproval() || [...connections.values()].some(link => link.client.pendingRequests || link.inFlight.size)) retry(500);
      return;
    }
    let changed = false;
    preparing = true;
    try {
      if (!await bridge.prepareSleep(id, hosts)) return;
      if (id !== generation || blocked() || JSON.stringify(plan()) !== JSON.stringify(hosts)) {
        changed = true;
        bridge.sleep(id);
        return;
      }
      try {
        flushInputs();
        flushChats();
        bridge.sleep(id, remember());
        generation = 0;
      } catch (error) {
        // 草稿没有落盘就不能销毁窗口。
        bridge.sleep(id);
        throw error;
      }
    } finally {
      preparing = false;
      if (generation && (changed || id !== generation)) retry();
    }
  }
  bridge.onSleep(id => {
    generation = id;
    retry();
  });
  useWindowVisible.subscribe(visible => {
    if (visible) generation = 0;
  });
  useApp.subscribe((state, old) => {
    if (generation && (state.hosts !== old.hosts || state.sessions !== old.sessions)) retry();
  });
  useInstalls.subscribe(() => retry());
  useProposals.subscribe(() => retry());
  useUpdates.subscribe(() => retry());
  uploads.subscribe(() => retry());
  useWorkbench.subscribe(() => retry());
}
