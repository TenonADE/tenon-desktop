import { contextBridge, ipcRenderer } from "electron";
import {
  Channels,
  TRANSPORT_PORT_MESSAGE,
  type DesktopBridge,
  type TransportOpenResult,
} from "../shared/bridge";

// MessagePort 不能经 contextBridge 传递，改由 window.postMessage 转交到页面主世界。
ipcRenderer.on(Channels.transportPort, (event) => {
  const [port] = event.ports;
  if (port) window.postMessage(TRANSPORT_PORT_MESSAGE, "*", [port]);
});

const bridge: DesktopBridge = {
  platform: process.platform,
  openTransport: () => ipcRenderer.invoke(Channels.transportOpen) as Promise<TransportOpenResult>,
};

contextBridge.exposeInMainWorld("tenon", bridge);
