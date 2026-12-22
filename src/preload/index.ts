import { contextBridge, ipcRenderer } from "electron";
import {
  Channels,
  TRANSPORT_PORT_MESSAGE,
  type DesktopBridge,
  type HostResult,
  type Hosts,
  type TransportOpenResult,
} from "../shared/bridge";
import type { LanguageState } from "../shared/i18n";
import type { ImportThemeResult, ThemeState } from "../shared/theme";

// MessagePort 不能经 contextBridge 传递，改由 window.postMessage 转交到页面主世界。
ipcRenderer.on(Channels.transportPort, (event, requestId: string) => {
  const [port] = event.ports;
  if (port) window.postMessage({ type: TRANSPORT_PORT_MESSAGE, requestId }, "*", [port]);
});

const bridge: DesktopBridge = {
  platform: process.platform,
  openTransport: (id, requestId) => ipcRenderer.invoke(Channels.transportOpen, id, requestId) as Promise<TransportOpenResult>,
  listHosts: () => ipcRenderer.invoke(Channels.hostsList) as Promise<Hosts>,
  selectHost: (id) => ipcRenderer.invoke(Channels.hostsSelect, id) as Promise<HostResult>,
  pairHost: (link) => ipcRenderer.invoke(Channels.hostsPair, link) as Promise<HostResult>,
  pickDirectory: (title) => ipcRenderer.invoke(Channels.dialogPickDirectory, title) as Promise<string | null>,
  openDirectory: (path) => ipcRenderer.invoke(Channels.shellOpenDirectory, path) as Promise<boolean>,
  getLanguage: () => ipcRenderer.invoke(Channels.languageGet) as Promise<LanguageState>,
  setLanguage: (preference) => ipcRenderer.invoke(Channels.languageSet, preference) as Promise<LanguageState>,
  getTheme: () => ipcRenderer.invoke(Channels.themeGet) as Promise<ThemeState>,
  setTheme: (change) => ipcRenderer.invoke(Channels.themeSet, change) as Promise<ThemeState>,
  importTheme: () => ipcRenderer.invoke(Channels.themeImport) as Promise<ImportThemeResult | null>,
  exportTheme: () => ipcRenderer.invoke(Channels.themeExport) as Promise<void>,
  removeTheme: (id) => ipcRenderer.invoke(Channels.themeRemove, id) as Promise<ThemeState>,
};

contextBridge.exposeInMainWorld("tenon", bridge);
