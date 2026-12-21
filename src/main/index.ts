import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, type IpcMainInvokeEvent } from "electron";
import { Channels, type HostInfo, type HostResult } from "../shared/bridge";
import { closeAllLinks, openTransport, pairHost } from "./daemon-link";
import { HostDirectory } from "./hosts";

const background = process.argv.includes("--background");
if (background && process.platform === "darwin") app.setActivationPolicy("accessory");

// 一台机器只跑一个桌面端实例；第二次启动时聚焦已有窗口。
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
  let directory: HostDirectory | undefined;
  // TENON_MOCK=1 时渲染层用内置的模拟 daemon；开发菜单里也能切换。
  let mockMode = process.env.TENON_MOCK === "1";

  const loadRenderer = (window: BrowserWindow) => {
    const query: Record<string, string> = mockMode ? { mock: "1" } : {};
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl) {
      const url = new URL(devUrl);
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
      void window.loadURL(url.toString());
    } else {
      void window.loadFile(join(__dirname, "../renderer/index.html"), { query });
    }
  };

  const createWindow = () => {
    const window = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 760,
      minHeight: 520,
      show: false,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      trafficLightPosition: { x: 14, y: 14 },
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.once("ready-to-show", () => {
      if (background) window.showInactive();
      else window.show();
    });
    // 外部链接交给系统浏览器，页面本身不跳转。
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (url !== window.webContents.getURL()) event.preventDefault();
    });
    window.on("closed", () => {
      if (mainWindow === window) mainWindow = null;
    });
    loadRenderer(window);
    mainWindow = window;
  };

  const buildMenu = () => {
    const template: Electron.MenuItemConstructorOptions[] = [
      ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
      { role: "editMenu" },
      { role: "viewMenu" },
      {
        label: "Developer",
        submenu: [
          {
            label: "Mock daemon",
            type: "checkbox",
            checked: mockMode,
            click: (item) => {
              mockMode = item.checked;
              if (mainWindow) loadRenderer(mainWindow);
            },
          },
          { role: "toggleDevTools" },
        ],
      },
      { role: "windowMenu" },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };

  app.on("second-instance", () => {
    if (!mainWindow) return createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    // 仅允许应用资源和开发服务器。网络连接和 userData 下的文件均由主进程管理。
    const dev = process.env.ELECTRON_RENDERER_URL;
    const renderer = pathToFileURL(join(__dirname, "../renderer") + sep).href;
    session.defaultSession.webRequest.onBeforeRequest(({ url }, done) => {
      const target = new URL(url);
      if (target.protocol === "file:") return done({ cancel: !target.href.startsWith(renderer) });
      if (["http:", "https:", "ws:", "wss:"].includes(target.protocol)) {
        return done({ cancel: !dev || target.host !== new URL(dev).host });
      }
      done({});
    });
    function checkSender(event: IpcMainInvokeEvent): BrowserWindow {
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
        throw new Error("无效的页面");
      }
      return mainWindow;
    }
    function hosts(event: IpcMainInvokeEvent) {
      checkSender(event);
      return directory ??= new HostDirectory(app.getPath("userData"));
    }
    async function changeHost(change: () => HostInfo | null | Promise<HostInfo>): Promise<HostResult> {
      try {
        const current = await change();
        closeAllLinks("主机已切换");
        return { ok: true, current };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "切换主机失败" };
      }
    }
    ipcMain.handle(Channels.hostsList, (event) => hosts(event).list());
    ipcMain.handle(Channels.hostsPair, (event, link: string) =>
      changeHost(() => pairHost(event.sender, hosts(event), link)));
    ipcMain.handle(Channels.hostsSelect, (event, id: string | null) =>
      changeHost(() => hosts(event).select(id)));
    ipcMain.handle(Channels.dialogPickDirectory, async (event, title: string) => {
      const result = await dialog.showOpenDialog(checkSender(event), { title, properties: ["openDirectory"] });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });
    ipcMain.handle(Channels.transportOpen, (event, id: string | null, requestId: string) =>
      openTransport(event.sender, hosts(event), id, requestId));
    buildMenu();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // daemon 是独立进程，窗口关闭和应用退出都不停止它，只断开本端连接。
  app.on("before-quit", () => {
    closeAllLinks("应用退出");
    directory?.close();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => app.quit());
  }
}
