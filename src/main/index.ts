import { WindowSleep } from "./window-sleep";
import type { WatchHost } from "../shared/notification-monitor";
import { mkdirSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { artifactName } from "./artifact-name";
import { cancelPreview, capturePreview } from "./artifact-preview";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { HostRoutes } from "@tenonade/protocol";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, session, shell, type IpcMainInvokeEvent } from "electron";
import { ARTIFACT_SCHEME, Channels, LOCAL_HOST, type BackgroundChange, type CacheRequest, type HostResult, type Route, type SessionNotification, type UpdateRequest } from "../shared/bridge";
import { isLanguagePreference } from "../shared/i18n";
import { themePreference } from "../shared/theme";
import { parseVersion } from "../shared/version";
import { agentSetup, cancelInstall, installAgent, loginAgent, stopInstalls } from "./agent-setup";
import { closeLinks, openTransport, pairHost } from "./daemon-link";
import { cancelCompress, compressVideo, feedbackClient, sendFeedback, sendFeedbackFile, stopCompress } from "./feedback";
import { localLogs } from "./feedback-logs";
import { HostDirectory } from "./hosts";
import { ContentCache } from "./content-cache";
import { backgroundState, changeBackground, installTool, stopOnQuit, stopsOnQuit } from "./local-daemon";
import { initLanguage, languageState, setLanguage, t } from "./language";
import { blockPanelNetwork, registerPanelScheme, serveArtifacts, servePanels } from "./panels";
import { cleanStages, isInstalled, reportReady, showWhenActive, updates } from "./updates";
import { Logs } from "./logging";
import { loadExternalImage } from "./remote-image";
import { readSettings, saveSettings } from "./settings";
import { connectWsl, listWsl, removeWsl, wslAgent, wslHosts } from "./wsl";

const background = process.argv.includes("--background");
if (background && process.platform === "darwin") app.setActivationPolicy("accessory");

// 从源码运行时用独立的数据目录、daemon 和单实例锁，可以和安装版同时打开。用户指定了其他 TENON_HOME 时照用户的来。
const devHome = join(homedir(), ".tenon-dev");
const separateDev = !app.isPackaged && process.env.TENON_MOCK !== "1" && resolve(process.env.TENON_HOME || devHome) === devHome;
if (separateDev) {
  process.env.TENON_HOME = devHome;
  const userData = `${app.getPath("userData")}-dev`;
  mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
}

// 先确定 userData，开发版显示名不参与目录和单实例锁的选择。
const name = app.isPackaged ? "Tenon" : "Tenon Dev";
if (!app.isPackaged) app.setName(name);

// 同一份数据只跑一个桌面端实例；第二次启动时聚焦已有窗口。
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerPanelScheme();
  let mainWindow: BrowserWindow | null = null;
  let notifications = false;
  let sleep: WindowSleep;
  let bounds: Electron.Rectangle | undefined;
  const delivered = new Set<string>();
  const notices = new Set<Notification>();
  let directory: HostDirectory | undefined;
  // 未打包时同测试版。
  const level = app.isPackaged && parseVersion(app.getVersion())?.channel || "beta";
  const logs = new Logs(app.getPath("userData"), level, undefined, () => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(Channels.logStopped);
  });
  void logs.start();
  logs.dailyEvent("Desktop started", { version: app.getVersion() });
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

  // macOS 隐藏窗口时页面可能仍报告 visible，窗口已被遮挡时也可能不发 hide/show。
  // 主动显隐后直接同步，窗口事件和重载覆盖系统操作与页面重新连接。
  const syncVisibility = () => {
    if (!mainWindow || mainWindow.webContents.isDestroyed()) return;
    const visible = mainWindow.isVisible() && !mainWindow.isMinimized();
    if (!visible) cancelPreview();
    mainWindow.webContents.send(Channels.windowVisible, visible);
  };

  const createWindow = (quiet = false) => {
    const window = new BrowserWindow({
      width: 1280,
      height: 820,
      ...bounds,
      minWidth: 760,
      minHeight: 520,
      show: false,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      // 在图标栏顶部居中，与侧栏顶部和主区顶栏的中线（距窗口顶 32）对齐。
      trafficLightPosition: { x: 20, y: 25 },
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    if (!app.isPackaged) {
      window.setTitle(name);
      window.on("page-title-updated", (event) => event.preventDefault());
    }
    // 沙箱内按键不会冒泡到查看器，只转发产物内的 Esc，不给页面注入脚本。
    window.webContents.on("before-input-event", (_, input) => {
      if (input.type === "keyDown" && input.key === "Escape" && !input.isComposing && !input.isAutoRepeat &&
          window.webContents.focusedFrame?.url.startsWith(ARTIFACT_SCHEME + ":")) {
        window.webContents.send(Channels.artifactEscape);
      }
    });
    window.webContents.on("did-navigate", () => cancelPreview());
    window.webContents.on("render-process-gone", (_event, { reason, exitCode }) => {
      cancelPreview();
      logs.dailyEvent("Renderer gone", { reason, exitCode });
    });
    window.once("ready-to-show", async () => {
      let updated: boolean;
      try { updated = await reportReady(); }
      catch {
        logs.dailyEvent("Update", { action: "app", result: "failed" });
        // 没有写入就绪信号，独立更新程序会恢复旧版。
        app.exit(1);
        return;
      }
      if (updated) logs.dailyEvent("Update", { action: "app", result: "success" });
      if (window.isDestroyed()) return;
      if (quiet && !window.isVisible()) {
        syncVisibility();
        if (notifications) sleep.close(window);
        return;
      }
      if (background) window.showInactive();
      else if (updated && process.platform === "darwin") showWhenActive(window);
      else window.show();
      syncVisibility();
    });
    // 外部链接交给系统浏览器，页面本身不跳转。
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (url !== window.webContents.getURL()) event.preventDefault();
    });
    window.on("show", () => { sleep.cancel(); syncVisibility(); });
    window.on("hide", syncVisibility);
    window.on("minimize", syncVisibility);
    window.on("restore", syncVisibility);
    window.webContents.on("did-finish-load", syncVisibility);
    window.on("close", (event) => {
      // 只有主动关窗才交接。最小化、系统隐藏和关闭模拟界面都不销毁。
      if (process.platform !== "darwin" || !notifications || stopped) return;
      event.preventDefault();
      bounds = window.getNormalBounds();
      window.hide();
      syncVisibility();
      if (!mockMode) sleep.close(window);
    });
    window.on("closed", () => {
      sleep.cancel();
      cancelPreview();
      if (mainWindow === window) mainWindow = null;
    });
    loadRenderer(window);
    mainWindow = window;
    return window;
  };

  const buildMenu = () => {
    const mac = process.platform === "darwin";
    const template: Electron.MenuItemConstructorOptions[] = [
      ...(mac ? [{
        label: name,
        submenu: [
          { role: "about" as const, label: t("menu.about", { app: name }) },
          { type: "separator" as const },
          { role: "services" as const, label: t("menu.services") },
          { type: "separator" as const },
          { role: "hide" as const, label: t("menu.hide", { app: name }) },
          { role: "hideOthers" as const, label: t("menu.hideOthers") },
          { role: "unhide" as const, label: t("menu.showAll") },
          { type: "separator" as const },
          { role: "quit" as const, label: t("menu.quit", { app: name }) },
        ],
      }] : []),
      {
        label: t("menu.edit"),
        submenu: [
          { role: "undo", label: t("menu.undo") },
          { role: "redo", label: t("menu.redo") },
          { type: "separator" },
          { role: "cut", label: t("menu.cut") },
          { role: "copy", label: t("menu.copy") },
          { role: "paste", label: t("menu.paste") },
          { role: "selectAll", label: t("menu.selectAll") },
        ],
      },
      {
        label: t("menu.view"),
        submenu: [
          { role: "reload", label: t("menu.reload") },
          { role: "forceReload", label: t("menu.forceReload") },
          { role: "toggleDevTools", label: t("menu.toggleDevTools") },
          { type: "separator" },
          { role: "resetZoom", label: t("menu.resetZoom") },
          { role: "zoomIn", label: t("menu.zoomIn") },
          { role: "zoomOut", label: t("menu.zoomOut") },
          { type: "separator" },
          { role: "togglefullscreen", label: t("menu.fullscreen") },
        ],
      },
      ...(!app.isPackaged ? [{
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
          { role: "toggleDevTools", label: t("menu.toggleDevTools") },
        ],
      } satisfies Electron.MenuItemConstructorOptions] : []),
      {
        label: t("menu.window"),
        submenu: [
          { role: "minimize", label: t("menu.minimize") },
          { role: "zoom", label: t("menu.zoom") },
          { role: "close", label: t("menu.closeWindow") },
          ...(mac ? [{ type: "separator" as const }, { role: "front" as const, label: t("menu.front") }] : []),
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };

  const showWindow = () => {
    if (!mainWindow) return createWindow();
    sleep.cancel();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    syncVisibility();
    mainWindow.focus();
    return mainWindow;
  };
  app.on("second-instance", showWindow);

  void app.whenReady().then(async () => {
    const settingsFile = join(app.getPath("userData"), "settings.json");
    initLanguage(settingsFile, app.getPreferredSystemLanguages());
    let theme = themePreference(readSettings(settingsFile).theme);
    // 深浅由 themeSource 统一控制，样式里的 prefers-color-scheme、原生菜单和窗口都跟着走。
    nativeTheme.themeSource = theme.appearance;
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
    await blockPanelNetwork(dev);
    servePanels(() => mainWindow?.webContents);
    serveArtifacts(() => mainWindow?.webContents);
    const fromWindow = (event: Electron.IpcMainEvent | IpcMainInvokeEvent) =>
      event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
    function checkSender(event: IpcMainInvokeEvent): BrowserWindow {
      if (!mainWindow || !fromWindow(event)) {
        throw new Error(t("main.invalidPage"));
      }
      return mainWindow;
    }
    function hosts() {
      return directory ??= new HostDirectory(app.getPath("userData"));
    }
    ipcMain.handle(Channels.capturePreview, (event, url: string, width: number, height: number) => {
      const window = checkSender(event);
      return window.isVisible() && !window.isMinimized() ? capturePreview(url, width, height) : null;
    });
    ipcMain.on(Channels.cancelPreview, (event, url: string) => {
      if (fromWindow(event)) cancelPreview(url);
    });
    ipcMain.on(Channels.badge, (event, count: number | null) => {
      if (!fromWindow(event)) return;
      notifications = count !== null;
      if (!notifications || !sleep.resuming) setBadge(count ?? 0);
    });
    const setBadge = (count: number) => app.dock?.setBadge(count ? String(count) : "");
    function showNotice({ title, body, sessionId, hostId, seq }: SessionNotification) {
      if (!notifications || !Notification.isSupported()) return;
      // 窗口与后台短暂同时在线。同一件事只展示一次。
      const key = JSON.stringify([hostId, sessionId, seq]);
      if (delivered.has(key)) return;
      delivered.add(key);
      if (delivered.size > 256) delivered.delete(delivered.values().next().value!);
      const notice = new Notification({ title, body });
      notices.add(notice);
      const release = () => notices.delete(notice);
      notice.once("close", release);
      notice.once("failed", release);
      notice.once("click", () => {
        release();
        const loading = !mainWindow || mainWindow.webContents.isLoadingMainFrame();
        const window = showWindow();
        const open = () => window.webContents.send(Channels.notificationClick, sessionId, hostId);
        if (loading) window.webContents.once("did-finish-load", open);
        else open();
      });
      notice.show();
    }
    ipcMain.on(Channels.notify, (event, notice: SessionNotification) => {
      if (fromWindow(event)) showNotice(notice);
    });
    ipcMain.on(Channels.log, (event, record) => {
      if (fromWindow(event)) logs.renderer(record);
    });
    ipcMain.handle(Channels.logStatus, (event, action: unknown) => {
      checkSender(event);
      if (action !== undefined && action !== "clear" && typeof action !== "boolean") throw new Error("Invalid log action");
      return logs.status(action);
    });
    const listHosts = () => [...hosts().list(), ...wslHosts()];
    const cache = new ContentCache(join(app.getPath("userData"), "content-cache", "v1"),
      resolve(process.env.TENON_HOME || join(homedir(), ".tenon")));
    sleep = new WindowSleep(hosts, showNotice, setBadge, (hostId, deleted) => {
      void cache.access(deleted ? { hostId, deleted } : { hostId, forget: true });
    }, () => {
      if (!mainWindow && !quitting) createWindow(true);
    });
    ipcMain.handle(Channels.prepareSleep, (event, id: number, plan: WatchHost[]) => {
      const window = checkSender(event);
      return !mockMode && notifications && sleep.prepare(window, id, plan);
    });
    ipcMain.on(Channels.sleep, (event, id: number, saved?: string) => {
      if (fromWindow(event) && mainWindow) sleep.commit(mainWindow, id, saved);
    });
    ipcMain.handle(Channels.resume, event => {
      checkSender(event);
      return sleep.resume();
    });
    ipcMain.on(Channels.subscribed, (event, hostId: string) => {
      if (fromWindow(event)) sleep.subscribed(hostId);
    });
    // pagehide 在 before-quit 之后。窗口全部关闭时，最后一批缓存可能还在写入。
    app.once("will-quit", event => {
      if (!cache.draining) return;
      event.preventDefault();
      void cache.draining.then(() => app.quit());
    });
    ipcMain.handle(Channels.cache, (event, request: CacheRequest) => {
      checkSender(event);
      if (mockMode || (request.hostId !== LOCAL_HOST && !listHosts().some(host => host.id === request.hostId))) return;
      return cache.access(request);
    });
    ipcMain.handle(Channels.wslList, (event) => {
      checkSender(event);
      return listWsl();
    });
    ipcMain.handle(Channels.wslConnect, async (event, distro: string): Promise<HostResult> => {
      checkSender(event);
      try {
        const result = await connectWsl(distro);
        event.sender.send(Channels.hostsChanged, listHosts());
        return { ok: true, ...result };
      } catch (error) {
        const known = [t("wsl.busy"), t("wsl.node"), t("wsl.unavailable"), t("wsl.clone")];
        return { ok: false, error: error instanceof Error && known.includes(error.message) ? error.message : t("wsl.failed") };
      }
    });
    ipcMain.handle(Channels.wslAgent, (event, id: string, harness: unknown, action: unknown) => {
      checkSender(event);
      return wslAgent(id, harness, action);
    });
    ipcMain.handle(Channels.hostsList, (event) => {
      checkSender(event);
      return listHosts();
    });
    ipcMain.handle(Channels.hostsPair, async (event, link: string): Promise<HostResult> => {
      checkSender(event);
      try {
        logs.dailyEvent("Action", { action: "pairHost" });
        const host = await pairHost(event.sender, hosts(), link);
        event.sender.send(Channels.hostsChanged, listHosts());
        return { ok: true, host };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : t("main.connectFailed") };
      }
    });
    ipcMain.handle(Channels.hostsPendingPeer, (event, id: string, peerRelay: boolean) => {
      checkSender(event);
      return hosts().takePendingPeer(id, peerRelay);
    });
    ipcMain.handle(Channels.hostsFinishPeer, (event, id: string, updateId: string, peerRelay: boolean) => {
      checkSender(event);
      hosts().finishPeer(id, updateId, peerRelay);
    });
    ipcMain.handle(Channels.hostsSaveRoutes, (event, id: string, routes: HostRoutes, direct: boolean) => {
      checkSender(event);
      return hosts().saveRoutes(id, routes, direct);
    });
    ipcMain.handle(Channels.hostsRemove, (event, id: string) => {
      checkSender(event);
      logs.dailyEvent("Action", { action: "removeHost" });
      if (!removeWsl(id)) hosts().remove(id);
      if (sleep.resuming) sleep.stop();
      void cache.access({ hostId: id, forget: true });
      closeLinks(t("main.pairFirst"), id);
      event.sender.send(Channels.hostsChanged, listHosts());
    });
    ipcMain.handle(Channels.loadExternalImage, (event, url: unknown) => {
      checkSender(event);
      return loadExternalImage(url);
    });
    ipcMain.handle(Channels.dialogSaveArtifact, async (event, title: string, data: Uint8Array) => {
      const owner = checkSender(event);
      if (typeof title !== "string" || !(data instanceof Uint8Array) || data.length > 96 * 1024 * 1024) throw new Error("Invalid artifact");
      const result = await dialog.showSaveDialog(owner, {
        defaultPath: artifactName(title), filters: [{ name: "Tenon", extensions: ["tenon"] }],
      });
      if (!result.canceled && result.filePath) await writeFile(result.filePath, data);
    });
    ipcMain.handle(Channels.dialogPickDirectory, async (event, title: string) => {
      const result = await dialog.showOpenDialog(checkSender(event), { title, properties: ["openDirectory"] });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });
    ipcMain.handle(Channels.shellOpenDirectory, async (event, path: unknown) => {
      checkSender(event);
      if (typeof path !== "string" || !isAbsolute(path) || !statSync(path, { throwIfNoEntry: false })?.isDirectory()) return false;
      return (await shell.openPath(path)) === "";
    });
    ipcMain.handle(Channels.languageGet, (event) => {
      checkSender(event);
      return languageState();
    });
    ipcMain.handle(Channels.languageSet, (event, preference: unknown) => {
      checkSender(event);
      if (!isLanguagePreference(preference)) throw new Error("Invalid language");
      logs.dailyEvent("Action", { action: "setLanguage" });
      const state = setLanguage(preference);
      buildMenu();
      return state;
    });
    ipcMain.handle(Channels.themeGet, (event) => {
      checkSender(event);
      return theme;
    });
    ipcMain.handle(Channels.themeSet, (event, change: unknown) => {
      checkSender(event);
      logs.dailyEvent("Action", { action: "setTheme" });
      const next = themePreference(change, theme);
      saveSettings(settingsFile, { theme: next });
      theme = next;
      nativeTheme.themeSource = theme.appearance;
      return theme;
    });
    ipcMain.handle(Channels.updates, (event, request: UpdateRequest) => {
      checkSender(event);
      return updates(request, hosts, logs, (percent) => {
        if (!event.sender.isDestroyed()) event.sender.send(Channels.updates, percent);
      });
    });
    ipcMain.handle(Channels.backgroundGet, (event) => {
      checkSender(event);
      return backgroundState();
    });
    ipcMain.handle(Channels.backgroundSet, (event, change: BackgroundChange) => {
      checkSender(event);
      return changeBackground(change);
    });
    ipcMain.handle(Channels.backgroundInstallTool, (event) => {
      checkSender(event);
      return installTool();
    });
    // “使用系统代理”存在 daemon，由渲染层传来。
    const proxyResolver = (systemProxy: unknown) => async (url: string) =>
      systemProxy === false ? "DIRECT" : session.defaultSession.resolveProxy(url);
    ipcMain.handle(Channels.agentSetup, (event, harness: unknown) => {
      checkSender(event);
      return agentSetup(harness);
    });
    ipcMain.handle(Channels.agentInstall, async (event, harness: unknown, method: unknown, systemProxy: unknown) => {
      checkSender(event);
      const result = await installAgent(harness, method, proxyResolver(systemProxy));
      logs.dailyEvent("Agent install", { harness, method, result: result.ok ? "success" : result.reason });
      return result;
    });
    ipcMain.handle(Channels.agentCancelInstall, (event, harness: unknown) => {
      checkSender(event);
      return cancelInstall(harness);
    });
    ipcMain.handle(Channels.agentLogin, (event, harness: unknown, systemProxy: unknown) => {
      checkSender(event);
      logs.dailyEvent("Action", { action: "loginAgent" });
      return loginAgent(harness, proxyResolver(systemProxy), app.getPath("temp"));
    });
    ipcMain.handle(Channels.onboardedGet, (event) => {
      checkSender(event);
      const { onboarded } = readSettings(settingsFile);
      return typeof onboarded === "boolean" ? onboarded : undefined;
    });
    ipcMain.handle(Channels.onboardedSet, (event, value: unknown) => {
      checkSender(event);
      if (typeof value !== "boolean") throw new Error("Invalid onboarded value");
      saveSettings(settingsFile, { onboarded: value });
    });
    ipcMain.handle(Channels.feedbackClient, (event) => {
      checkSender(event);
      return feedbackClient();
    });
    ipcMain.handle(Channels.feedbackLogs, async (event, daemon: boolean) => {
      checkSender(event);
      // 等排队的记录写完再读。
      await logs.status();
      return localLogs(app.getPath("userData"), daemon);
    });
    const feedbackProgress = (event: IpcMainInvokeEvent, fileId: string) => (percent: number) => {
      if (!event.sender.isDestroyed()) event.sender.send(Channels.feedbackProgress, fileId, percent);
    };
    ipcMain.handle(Channels.feedbackCompress, (event, id: string, path: string) => {
      checkSender(event);
      return compressVideo(id, path, feedbackProgress(event, id));
    });
    ipcMain.handle(Channels.feedbackCancelCompress, (event, id: string) => {
      checkSender(event);
      cancelCompress(id);
    });
    ipcMain.handle(Channels.feedbackSend, async (event, id: string, submission: unknown) => {
      checkSender(event);
      const result = await sendFeedback(id, submission);
      logs.dailyEvent("Feedback", { result: result.ok ? "success" : result.reason });
      return result;
    });
    ipcMain.handle(Channels.feedbackSendFile, (event, id: string, fileId: string, data: Uint8Array) => {
      checkSender(event);
      return sendFeedbackFile(id, fileId, data, feedbackProgress(event, fileId));
    });
    ipcMain.handle(Channels.transportOpen, (event, id: string, requestId: string, route: Route) => {
      checkSender(event);
      return openTransport(event.sender, hosts, id, requestId, route);
    });
    if (isInstalled()) void cleanStages().catch(() => logs.dailyEvent("Update", { action: "clean", result: "failed" }));
    buildMenu();
    createWindow();
    if (process.argv.includes("--tenon-rollback")) {
      logs.dailyEvent("Update", { action: "app", result: "restored" });
      // 没有父窗口的提示会在 macOS 上卡住主线程，等主窗口显示后再挂上去。createWindow 先注册的监听已经显示了窗口。
      const window = mainWindow!;
      window.once("ready-to-show", () => void dialog.showMessageBox(window, { type: "error", message: t("update.restored") }));
    }
    app.on("activate", showWindow);
  });

  // daemon 是独立进程，默认窗口关闭和应用退出都不停止它，只断开本端连接。
  let quitting: Promise<void> | undefined;
  let stopped = false;
  let signalled = false;
  app.on("before-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    quitting ??= (async () => {
      if (stopsOnQuit() && !await stopOnQuit(signalled)) return;
      sleep?.stop();
      closeLinks(t("main.appQuit"));
      await stopInstalls();
      await stopCompress();
      directory?.close();
      logs.dailyEvent("Desktop stopped");
      await logs.close();
      stopped = true;
      app.quit();
    })().finally(() => { quitting = undefined; });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      signalled = true;
      app.quit();
    });
  }
}
