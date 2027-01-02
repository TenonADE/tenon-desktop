import type { FeedbackClient } from "@tenonade/protocol/feedback";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import {
  Channels,
  TRANSPORT_PORT_MESSAGE,
  type AgentSetup,
  type BackgroundState,
  type CompressResult,
  type FeedbackResult,
  type UpdateState,
  type DesktopBridge,
  type HostResult,
  type HostInfo,
  type InstallResult,
  type LocalLogs,
  type PendingPeer,
  type TransportOpenResult,
} from "../shared/bridge";
import type { LanguageState } from "../shared/i18n";
import type { ThemePreference } from "../shared/theme";

// MessagePort 不能经 contextBridge 传递，改由 window.postMessage 转交到页面主世界。
ipcRenderer.on(Channels.transportPort, (event, requestId: string) => {
  const [port] = event.ports;
  if (port) window.postMessage({ type: TRANSPORT_PORT_MESSAGE, requestId }, "*", [port]);
});

/** 调用期间接收这个附件的进度。 */
async function withProgress<T>(fileId: string, progress: (percent: number) => void, run: () => Promise<T>): Promise<T> {
  const receive = (_event: Electron.IpcRendererEvent, id: string, percent: number) => { if (id === fileId) progress(percent); };
  ipcRenderer.on(Channels.feedbackProgress, receive);
  try {
    return await run();
  } finally {
    ipcRenderer.removeListener(Channels.feedbackProgress, receive);
  }
}

const bridge: DesktopBridge = {
  platform: process.platform,
  cache: request => ipcRenderer.invoke(Channels.cache, request),
  onSleep: listener => { ipcRenderer.on(Channels.sleep, (_event, generation: number) => listener(generation)); },
  prepareSleep: (generation, hosts) => ipcRenderer.invoke(Channels.prepareSleep, generation, hosts),
  sleep: (generation, state) => ipcRenderer.send(Channels.sleep, generation, state),
  resume: () => ipcRenderer.invoke(Channels.resume),
  subscribed: id => ipcRenderer.send(Channels.subscribed, id),
  onWindowVisibility: listener => {
    ipcRenderer.on(Channels.windowVisible, (_event, visible: boolean) => listener(visible));
  },
  notify: notice => ipcRenderer.send(Channels.notify, notice),
  onNotificationClick: listener => {
    ipcRenderer.on(Channels.notificationClick, (_event, sessionId: string, hostId: string) => listener(sessionId, hostId));
  },
  setBadge: count => ipcRenderer.send(Channels.badge, count),
  log: event => ipcRenderer.send(Channels.log, event),
  logStatus: action => ipcRenderer.invoke(Channels.logStatus, action),
  onLogStopped: listener => { ipcRenderer.on(Channels.logStopped, () => listener()); },
  openTransport: (id, requestId, route) => ipcRenderer.invoke(Channels.transportOpen, id, requestId, route) as Promise<TransportOpenResult>,
  listHosts: () => ipcRenderer.invoke(Channels.hostsList) as Promise<HostInfo[]>,
  onHostsChanged: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, hosts: HostInfo[]) => listener(hosts);
    ipcRenderer.on(Channels.hostsChanged, receive);
    return () => ipcRenderer.removeListener(Channels.hostsChanged, receive);
  },
  removeHost: (id) => ipcRenderer.invoke(Channels.hostsRemove, id) as Promise<void>,
  pairHost: (link) => ipcRenderer.invoke(Channels.hostsPair, link) as Promise<HostResult>,
  listWsl: () => ipcRenderer.invoke(Channels.wslList) as Promise<string[]>,
  connectWsl: (distro) => ipcRenderer.invoke(Channels.wslConnect, distro) as Promise<HostResult>,
  wslAgent: (id, harness, action) => ipcRenderer.invoke(Channels.wslAgent, id, harness, action) as Promise<void>,
  takePendingPeer: (id, peerRelay) => ipcRenderer.invoke(Channels.hostsPendingPeer, id, peerRelay) as Promise<PendingPeer | undefined>,
  finishPeer: (id, updateId, peerRelay) => ipcRenderer.invoke(Channels.hostsFinishPeer, id, updateId, peerRelay) as Promise<void>,
  saveRoutes: (id, routes, direct) => ipcRenderer.invoke(Channels.hostsSaveRoutes, id, routes, direct) as Promise<boolean>,
  saveArtifact: (title, data) => ipcRenderer.invoke(Channels.dialogSaveArtifact, title, data),
  pickDirectory: (title) => ipcRenderer.invoke(Channels.dialogPickDirectory, title) as Promise<string | null>,
  loadExternalImage: (url) => ipcRenderer.invoke(Channels.loadExternalImage, url) as Promise<Uint8Array | null>,
  openDirectory: (path) => ipcRenderer.invoke(Channels.shellOpenDirectory, path) as Promise<boolean>,
  getLanguage: () => ipcRenderer.invoke(Channels.languageGet) as Promise<LanguageState>,
  setLanguage: (preference) => ipcRenderer.invoke(Channels.languageSet, preference) as Promise<LanguageState>,
  getTheme: () => ipcRenderer.invoke(Channels.themeGet) as Promise<ThemePreference>,
  setTheme: (change) => ipcRenderer.invoke(Channels.themeSet, change) as Promise<ThemePreference>,
  updates: async (request, progress) => {
    const receive = (_event: Electron.IpcRendererEvent, percent: number) => progress?.(percent);
    if (progress) ipcRenderer.on(Channels.updates, receive);
    try {
      return await ipcRenderer.invoke(Channels.updates, request) as UpdateState;
    } finally {
      ipcRenderer.removeListener(Channels.updates, receive);
    }
  },
  getBackground: () => ipcRenderer.invoke(Channels.backgroundGet) as Promise<BackgroundState | null>,
  setBackground: (change) => ipcRenderer.invoke(Channels.backgroundSet, change) as Promise<BackgroundState | null>,
  installTool: () => ipcRenderer.invoke(Channels.backgroundInstallTool) as Promise<BackgroundState | null>,
  agentSetup: (harness) => ipcRenderer.invoke(Channels.agentSetup, harness) as Promise<AgentSetup>,
  installAgent: (harness, method, systemProxy) => ipcRenderer.invoke(Channels.agentInstall, harness, method, systemProxy) as Promise<InstallResult>,
  cancelInstall: (harness) => ipcRenderer.invoke(Channels.agentCancelInstall, harness) as Promise<void>,
  loginAgent: (harness, systemProxy) => ipcRenderer.invoke(Channels.agentLogin, harness, systemProxy) as Promise<void>,
  getOnboarded: () => ipcRenderer.invoke(Channels.onboardedGet) as Promise<boolean | undefined>,
  setOnboarded: (value) => ipcRenderer.invoke(Channels.onboardedSet, value) as Promise<void>,
  feedbackClient: () => ipcRenderer.invoke(Channels.feedbackClient) as Promise<FeedbackClient>,
  feedbackLogs: (daemon) => ipcRenderer.invoke(Channels.feedbackLogs, daemon) as Promise<LocalLogs>,
  compressVideo: (id, file, progress) => withProgress(id, progress, () =>
    ipcRenderer.invoke(Channels.feedbackCompress, id, webUtils.getPathForFile(file)) as Promise<CompressResult>),
  cancelCompress: (id) => ipcRenderer.invoke(Channels.feedbackCancelCompress, id) as Promise<void>,
  sendFeedback: (id, submission) => ipcRenderer.invoke(Channels.feedbackSend, id, submission) as Promise<FeedbackResult>,
  sendFeedbackFile: (id, fileId, data, progress) => withProgress(fileId, progress, () =>
    ipcRenderer.invoke(Channels.feedbackSendFile, id, fileId, data) as Promise<FeedbackResult>),
  servePanels: (load) => {
    ipcRenderer.on(Channels.panelAsset, (_event, requestId: number, mount: string, path: string) => {
      void load(mount, path).catch(() => null).then((data) => ipcRenderer.send(Channels.panelAsset, requestId, data));
    });
  },
  capturePreview: (url, width, height) => ipcRenderer.invoke(Channels.capturePreview, url, width, height),
  cancelPreview: url => ipcRenderer.send(Channels.cancelPreview, url),
  onArtifactEscape: listener => {
    const receive = () => listener();
    ipcRenderer.on(Channels.artifactEscape, receive);
    return () => ipcRenderer.removeListener(Channels.artifactEscape, receive);
  },
  serveArtifacts: (load) => {
    ipcRenderer.on(Channels.artifactAsset, (_event, requestId: number, openId: string, path: string) => {
      void load(openId, path).catch(() => null).then((data) => ipcRenderer.send(Channels.artifactAsset, requestId, data));
    });
  },
};

contextBridge.exposeInMainWorld("tenon", bridge);
