import { contextBridge, ipcRenderer } from "electron";
import {
  Channels,
  TRANSPORT_PORT_MESSAGE,
  type DesktopBridge,
  type HostResult,
  type Hosts,
  type TransportOpenResult,
} from "../shared/bridge";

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
};

contextBridge.exposeInMainWorld("tenon", bridge);
