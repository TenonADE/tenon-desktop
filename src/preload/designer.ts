// 设计版的 preload：正式版的桥接照用，另外提供 window.tenonDesign。
import "./index";
import { contextBridge, ipcRenderer } from "electron";
import { DesignChannels, type DesignBridge, type DesignInfo, type DesignUpdate } from "../shared/design";

const bridge: DesignBridge = {
  info: () => ipcRenderer.invoke(DesignChannels.info) as Promise<DesignInfo>,
  capture: () => ipcRenderer.invoke(DesignChannels.capture) as Promise<Uint8Array>,
  send: (feedback, images) => ipcRenderer.invoke(DesignChannels.send, feedback, images) as Promise<{ uploaded: boolean }>,
  pending: () => ipcRenderer.invoke(DesignChannels.pending) as Promise<number>,
  check: () => ipcRenderer.invoke(DesignChannels.check) as Promise<DesignUpdate | null>,
  install: async (progress) => {
    const receive = (_event: Electron.IpcRendererEvent, percent: number) => progress(percent);
    ipcRenderer.on(DesignChannels.progress, receive);
    try {
      await ipcRenderer.invoke(DesignChannels.install);
    } finally {
      ipcRenderer.removeListener(DesignChannels.progress, receive);
    }
  },
  onOpenFeedback: (listener) => {
    const receive = () => listener();
    ipcRenderer.on(DesignChannels.openFeedback, receive);
    return () => ipcRenderer.removeListener(DesignChannels.openFeedback, receive);
  },
  prepare: (state) => ipcRenderer.invoke(DesignChannels.prepare, state) as Promise<void>,
  hover: (x, y, click) => ipcRenderer.invoke(DesignChannels.hover, x, y, click) as Promise<void>,
  inPanel: (code) => ipcRenderer.invoke(DesignChannels.inPanel, code) as Promise<unknown>,
  onStep: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, by: number) => listener(by);
    ipcRenderer.on(DesignChannels.step, receive);
    return () => ipcRenderer.removeListener(DesignChannels.step, receive);
  },
};

contextBridge.exposeInMainWorld("tenonDesign", bridge);
