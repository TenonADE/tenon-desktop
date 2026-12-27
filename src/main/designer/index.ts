// 设计版的主进程入口。界面是真的，数据全在渲染层的模拟 daemon 里，这里不连接也不启动真实 daemon。
import { mkdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { LogStatus } from "@tenonade/protocol";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, session, shell, type IpcMainInvokeEvent } from "electron";
import { Channels, PANEL_SCHEME, type BackgroundChange, type BackgroundState, type SessionNotification, type UpdateRequest, type UpdateState } from "../../shared/bridge";
import { DesignChannels, type DesignInfo, type Feedback, type FeedbackImage, type MainReply, type StatePreparation } from "../../shared/design";
import { isLanguagePreference } from "../../shared/i18n";
import { effectiveAppearance, exportTheme, type ImportThemeResult, type ThemeState } from "../../shared/theme";
import { initLanguage, languageState, setLanguage, t } from "../language";
import { blockPanelNetwork, registerPanelScheme, servePanels } from "../panels";
import { ThemeStore } from "../themes";
import downloads from "./downloads.jpg?inline";
import { flushFeedback, pendingFeedback, sendFeedback } from "./feedback";
import { checkUpdate, cleanStages, confirmUpdate, installUpdate } from "./update";

// 打包时由 electron.vite.design.config.ts 写入。
/* oxlint-disable no-underscore-dangle */
declare global {
  const __DESIGN_BUILD__: number;
  const __DESIGN_COMMIT__: string;
  const __DESIGN_URL__: string;
  const __DESIGN_KEY__: string;
}

const name = app.isPackaged ? "Tenon Design" : "Tenon Design Dev";
app.setName(name);
// 单实例锁按 userData 区分，要先定下目录。
if (!app.commandLine.hasSwitch("user-data-dir")) {
  const userData = join(app.getPath("appData"), name);
  mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
}

/** 正式版的更新、后台服务和日志在这里只是演示，改动都在内存里。 */
const initialDemo = () => ({
  update: { channel: "stable", current: "0.2.0", newer: false, targets: {} } as UpdateState,
  background: { keepRunning: true, autostart: false, tool: { installed: false, path: "~/.local/bin/tenon" } } as BackgroundState,
  logs: { type: "LogStatus", testEnabled: false, sizeBytes: 3_400_000, writeStopped: false } as LogStatus,
  directories: ["/Users/demo/Developer/new-app", "/Users/demo/Developer/shop", "/Users/demo/Documents/notes"],
  picked: 0,
});
let demo = initialDemo();

async function demoUpdates(request: UpdateRequest, progress: (percent: number) => void): Promise<UpdateState> {
  if (request.action === "check") {
    await delay(800);
    demo.update = { ...demo.update, latest: "0.2.1", newer: demo.update.current !== "0.2.1" };
  } else if (request.action === "channel") {
    demo.update = { ...demo.update, channel: request.channel, latest: undefined, newer: false };
  } else if (request.action === "app") {
    for (let percent = 0; percent <= 100; percent += 5) {
      progress(percent);
      await delay(120);
    }
    demo.update = { ...demo.update, current: request.version, newer: false };
  } else if (request.action === "save") {
    demo.update = { ...demo.update, targets: { ...demo.update.targets, [request.id]: request.target } };
  } else if (request.action === "daemon") {
    await delay(1500);
    return { ...demo.update, outcome: { state: "success", version: request.version } };
  }
  return demo.update;
}

/** 正在看的状态要求的回应，见 renderer/designer/states。 */
let replies: MainReply[] = [];

const findReply = (channel: string, request: unknown) => replies.findLast(({ call, when = {} }) => Channels[call] === channel
  && Object.entries(when).every(([key, value]) => (request as Record<string, unknown> | undefined)?.[key] === value));

async function answer(reply: MainReply, progress: (percent: number) => void, run: () => unknown): Promise<unknown> {
  if (reply.progress !== undefined) progress(reply.progress);
  if (reply.hang) return new Promise(() => {});
  if (reply.delay) await delay(reply.delay);
  if (reply.fail !== undefined) throw new Error(reply.fail);
  return "result" in reply ? reply.result : run();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerPanelScheme();
  let mainWindow: BrowserWindow | null = null;
  const notices = new Set<Notification>();

  const createWindow = () => {
    const window = new BrowserWindow({
      width: 1280,
      height: 820,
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
    window.setTitle(name);
    window.on("page-title-updated", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      confirmUpdate();
      // 自动检查时几个窗口一起开，不抢前台。
      if (process.argv.includes("--background")) window.showInactive();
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
    const dev = process.env.ELECTRON_RENDERER_URL;
    if (dev) void window.loadURL(`${dev}?mock=1`);
    else void window.loadFile(join(__dirname, "../renderer/index.html"), { query: { mock: "1" } });
    mainWindow = window;
    return window;
  };

  const showWindow = () => {
    if (!mainWindow) return createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return mainWindow;
  };
  app.on("second-instance", showWindow);

  const buildMenu = () => {
    const mac = process.platform === "darwin";
    Menu.setApplicationMenu(Menu.buildFromTemplate([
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
          {
            label: "反馈",
            accelerator: "CmdOrCtrl+Shift+F",
            click: () => mainWindow?.webContents.send(DesignChannels.openFeedback),
          },
          ...([["上一个状态", "Left", -1], ["下一个状态", "Right", 1]] as const).map(([label, arrow, by]) => ({
            label,
            accelerator: `CmdOrCtrl+Alt+${arrow}`,
            click: () => mainWindow?.webContents.send(DesignChannels.step, by),
          })),
          { type: "separator" },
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
      {
        label: t("menu.window"),
        submenu: [
          { role: "minimize", label: t("menu.minimize") },
          { role: "zoom", label: t("menu.zoom") },
          { role: "close", label: t("menu.closeWindow") },
          ...(mac ? [{ type: "separator" as const }, { role: "front" as const, label: t("menu.front") }] : []),
        ],
      },
    ]));
  };

  const fromWindow = (event: Electron.IpcMainEvent | IpcMainInvokeEvent) =>
    event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;

  /** 只接受主窗口主 frame 的调用。 */
  function handle<Args extends unknown[]>(channel: string, run: (window: BrowserWindow, ...args: Args) => unknown) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!mainWindow || !fromWindow(event)) throw new Error(t("main.invalidPage"));
      const window = mainWindow;
      const reply = findReply(channel, args[0]);
      return reply ? answer(reply, sendTo(window, channel), () => run(window, ...args as Args)) : run(window, ...args as Args);
    });
  }

  const sendTo = (window: BrowserWindow, channel: string) => (percent: number) => {
    if (!window.isDestroyed()) window.webContents.send(channel, percent);
  };

  /** 换大小之前的窗口，离开状态后恢复。 */
  let ownBounds: Electron.Rectangle | undefined;
  const resize = (window: BrowserWindow, size: StatePreparation["size"]) => {
    if (size) {
      ownBounds ??= window.getBounds();
      window.setContentSize(...size);
    } else if (ownBounds) {
      window.setBounds(ownBounds);
      ownBounds = undefined;
    }
  };

  void app.whenReady().then(async () => {
    initLanguage(join(app.getPath("userData"), "settings.json"), app.getPreferredSystemLanguages());
    const themes = new ThemeStore(app.getPath("userData"));
    // 深浅由 themeSource 统一控制，样式里的 prefers-color-scheme、原生菜单和窗口都跟着走。
    const applyTheme = (state: ThemeState) => {
      nativeTheme.themeSource = effectiveAppearance(state);
      return state;
    };
    applyTheme(themes.state());
    // Node 的 fetch 不走系统代理，反馈和更新换成 Chromium 的。用单独的 session，不受下面的限制。
    const network = session.fromPartition("design-network");
    globalThis.fetch = (input, init) => network.fetch(input instanceof URL ? input.href : input, init);
    // 仅允许应用资源和开发服务器。反馈和更新由主进程联网。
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

    ipcMain.on(Channels.badge, (event, count: number | null) => {
      if (fromWindow(event)) app.dock?.setBadge(count ? String(count) : "");
    });
    ipcMain.on(Channels.notify, (event, { title, body, sessionId, hostId }: SessionNotification) => {
      if (!fromWindow(event) || !Notification.isSupported()) return;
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
    });

    handle(Channels.languageGet, () => languageState());
    handle(Channels.languageSet, (_window, preference: unknown) => {
      if (!isLanguagePreference(preference)) throw new Error("Invalid language");
      const state = setLanguage(preference);
      buildMenu();
      return state;
    });
    handle(Channels.themeGet, () => themes.state());
    handle(Channels.themeSet, (_window, change: unknown) => applyTheme(themes.set(change)));
    handle(Channels.themeImageGet, () => themes.image());
    handle(Channels.themeImageSet, (_window, image: unknown) => applyTheme(themes.setImage(image)));
    handle(Channels.themeImport, async (window): Promise<ImportThemeResult | null> => {
      const filters = [{ name: t("theme.fileType"), extensions: ["json"] }];
      const { filePaths: [path] } = await dialog.showOpenDialog(window, { filters, properties: ["openFile"] });
      if (!path) return null;
      try {
        const ignored = themes.import(path);
        return { ok: true, state: applyTheme(themes.state()), ignored };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    });
    handle(Channels.themeExport, async (window) => {
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: "tenon-theme.json" });
      const state = themes.state();
      if (filePath) writeFileSync(filePath, exportTheme(state, state.theme?.name ?? t("theme.exportName")));
    });
    handle(Channels.themeRemove, (_window, id: unknown) => applyTheme(themes.remove(id)));

    handle(Channels.updates, (window, request: UpdateRequest) => demoUpdates(request, sendTo(window, Channels.updates)));
    handle(Channels.backgroundGet, () => demo.background);
    handle(Channels.backgroundSet, (_window, change: BackgroundChange) => demo.background = { ...demo.background, ...change });
    handle(Channels.backgroundInstallTool, () => demo.background = { ...demo.background, tool: { ...demo.background.tool, installed: true } });
    handle(Channels.logStatus, (_window, action?: boolean | "clear") => {
      if (action === "clear") demo.logs = { ...demo.logs, sizeBytes: 0 };
      else if (action !== undefined) {
        demo.logs = { ...demo.logs, testEnabled: action, testExpiresAt: action ? Date.now() + 2 * 3_600_000 : undefined };
      }
      return demo.logs;
    });
    handle(Channels.hostsList, () => []);
    // 演示时配对不经过这里，状态里用它演示正在配对和配对失败。
    handle(Channels.hostsPair, () => {});
    handle(Channels.dialogPickDirectory, () => demo.directories[demo.picked++ % demo.directories.length]);
    handle(Channels.shellOpenDirectory, () => true);
    // 外链图片不联网，都换成同一张演示图片。
    handle(Channels.loadExternalImage, () => Buffer.from(downloads.slice(downloads.indexOf(",") + 1), "base64"));

    handle(DesignChannels.info, (): DesignInfo => ({ build: __DESIGN_BUILD__, commit: __DESIGN_COMMIT__ }));
    handle(DesignChannels.capture, async (window) => (await window.webContents.capturePage()).toPNG());
    handle(DesignChannels.send, (_window, feedback: Feedback, images: FeedbackImage[]) => sendFeedback(feedback, images));
    handle(DesignChannels.pending, () => pendingFeedback());
    handle(DesignChannels.check, () => checkUpdate());
    handle(DesignChannels.install, (window) => installUpdate(sendTo(window, DesignChannels.progress)));
    handle(DesignChannels.prepare, (window, state: StatePreparation) => {
      ({ replies } = state);
      demo = initialDemo();
      resize(window, state.size);
      nativeTheme.themeSource = state.appearance ?? effectiveAppearance(themes.state());
    });
    handle(DesignChannels.hover, async ({ webContents }, x: number, y: number, click?: boolean) => {
      const zoom = webContents.getZoomFactor();
      const at = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
      webContents.sendInputEvent({ type: "mouseMove", ...at });
      if (!click) return;
      // 点击走调试协议，隔离进程里的网页也能收到。
      const tool = webContents.debugger;
      const attached = tool.isAttached();
      if (!attached) tool.attach();
      for (const type of ["mousePressed", "mouseReleased"]) await tool.sendCommand("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      if (!attached) tool.detach();
    });
    handle(DesignChannels.inPanel, async ({ webContents }, code: string) => {
      const frames = webContents.mainFrame.frames.filter(({ url }) => url.startsWith(PANEL_SCHEME + ":"));
      return (await Promise.all(frames.map((frame) => frame.executeJavaScript(code)))).find(Boolean);
    });

    void cleanStages().catch((error) => console.error("Update cleanup failed", error));
    void flushFeedback();
    buildMenu();
    const window = createWindow();
    if (process.argv.includes("--tenon-rollback")) {
      // 没有父窗口的提示会在 macOS 上卡住主线程，等主窗口显示后再挂上去。createWindow 先注册的监听已经显示了窗口。
      window.once("ready-to-show", () => void dialog.showMessageBox(window, { type: "error", message: t("update.restored") }));
    }
    app.on("activate", showWindow);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
