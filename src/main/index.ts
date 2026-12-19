import { join } from "node:path";
import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";
import { Channels } from "../shared/bridge";
import { closeAllLinks, openTransport } from "./daemon-link";

// 一台机器只跑一个桌面端实例；第二次启动时聚焦已有窗口。
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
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
    window.once("ready-to-show", () => window.show());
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
    ipcMain.handle(Channels.transportOpen, (event) => openTransport(event.sender));
    buildMenu();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // daemon 是独立进程，窗口关闭和应用退出都不停止它，只断开本端连接。
  app.on("before-quit", closeAllLinks);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => app.quit());
  }
}
