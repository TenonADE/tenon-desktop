import type { LogStatus } from "@tenonade/protocol";
import type { RendererLog } from "./logging";
import type { UpdateChannel } from "./version";
import type { LanguagePreference, LanguageState } from "./i18n";
import type { ImportThemeResult, ThemePreference, ThemeState } from "./theme";

// 主进程、preload、渲染层共用的通道名和桥接类型。
// 系统能力的通道一律按 `desktop:<域>:<动作>` 命名；业务消息不走这里，走 MessagePort。

export const Channels = {
  log: "desktop:logs:record",
  logStatus: "desktop:logs:status",
  logStopped: "desktop:logs:stopped",
  /** 按电脑独立连接，成功后主进程经 transportPort 送来 MessagePort。 */
  transportOpen: "desktop:transport:open",
  transportPort: "desktop:transport:port",
  hostsList: "desktop:hosts:list",
  hostsPair: "desktop:hosts:pair",
  hostsPendingPeer: "desktop:hosts:pending-peer",
  hostsFinishPeer: "desktop:hosts:finish-peer",
  hostsRemove: "desktop:hosts:remove",
  hostsChanged: "desktop:hosts:changed",
  /** 选本地目录，例如安装插件。取消时返回 null。 */
  dialogPickDirectory: "desktop:dialog:pick-directory",
  /** 在访达或资源管理器里打开本机的文件夹。 */
  shellOpenDirectory: "desktop:shell:open-directory",
  languageGet: "desktop:language:get",
  languageSet: "desktop:language:set",
  themeGet: "desktop:theme:get",
  themeSet: "desktop:theme:set",
  /** 选一个主题文件，校验后存进 userData 并启用。取消时返回 null。 */
  themeImport: "desktop:theme:import",
  themeExport: "desktop:theme:export",
  themeRemove: "desktop:theme:remove",
  /** 本机后台服务的运行方式和命令行工具，只有安装版可用。 */
  updates: "desktop:updates:run",
  backgroundGet: "desktop:background:get",
  backgroundSet: "desktop:background:set",
  backgroundInstallTool: "desktop:background:install-tool",
  /** 主进程向渲染层要面板网页的一个文件，渲染层用同一通道送回。 */
  panelAsset: "desktop:panel:asset",
} as const;

/** 面板网页的地址是 tenon-panel://<每次打开随机的 ID>/<插件目录内的路径>。 */
export const PANEL_SCHEME = "tenon-panel";

/** preload 把 MessagePort 转交给页面主世界时用的 window.postMessage 标记。 */
export const TRANSPORT_PORT_MESSAGE = "tenon:transport-port";

/** NDJSON 单行上限（字节），与 daemon 约定一致。 */
export const MAX_LINE_BYTES = 1024 * 1024;

export type TransportOpenResult = { ok: true } | { ok: false; error: string };

/** 远端 ID 是配对时核验的公钥，本机 Unix socket 单独保留一个键。 */
export const LOCAL_HOST = "local";

export interface HostInfo {
  id: string;
  name: string;
}

/** 一次配对或已验证的地址更新。只有新邀请的首次尝试可以恢复出站。 */
export interface PendingPeer extends HostInfo {
  updateId: string;
  deviceId: string;
  addresses: [string, ...string[]];
  restoreOutbound: boolean;
  /** 只刷新地址时已知用户身份，不再向对方请求绑定。 */
  pairedClientId?: string;
}

export type HostResult = { ok: true; host: HostInfo } | { ok: false; error: string };

/**
 * MessagePort 上主进程发往渲染层的帧：
 * - string：daemon 发来的一行 NDJSON（不含换行），主进程不解析；
 * - LinkClosed：socket 已断开，之后该端口不再有数据。
 * 渲染层发往主进程的帧只有 string，即要写给 daemon 的一行。
 */
export type LinkClosed = { link: "closed"; reason: string };
export type PortFrame = string | LinkClosed;

export interface BackgroundState {
  /** 退出 App 后后台服务继续运行。 */
  keepRunning: boolean;
  /** 登录电脑后自动启动后台服务。 */
  autostart: boolean;
  tool: { installed: boolean; path: string };
}

export type BackgroundChange = Partial<Pick<BackgroundState, "keepRunning" | "autostart">>;

export type UpdateRequest =
  | { action: "get" }
  | { action: "check" }
  | { action: "channel"; channel: UpdateChannel }
  | { action: "app"; version: string }
  | { action: "save"; id: string; target: string }
  | { action: "daemon"; id: string; target: string; version: string };

/** 其他电脑这次更新的结果。 */
export interface UpdateOutcome {
  state: "success" | "current" | "busy" | "restored" | "checksum" | "invalid" | "failed" | "app" | "missing" | "device"
    | "unreachable" | "hostKey" | "hostChanged" | "login" | "unconfirmed" | "unknown";
  version?: string;
}

export interface UpdateState {
  channel: UpdateChannel;
  current: string;
  latest?: string;
  newer: boolean;
  targets: Record<string, string>;
  message?: string;
  error?: string;
  outcome?: UpdateOutcome;
}

export interface DesktopBridge {
  log(event: RendererLog): void;
  logStatus(action?: boolean | "clear"): Promise<LogStatus>;
  onLogStopped(listener: () => void): void;
  updates(request: UpdateRequest, progress?: (percent: number) => void): Promise<UpdateState>;
  platform: string;
  openTransport(hostId: string, requestId: string): Promise<TransportOpenResult>;
  listHosts(): Promise<HostInfo[]>;
  onHostsChanged(listener: (hosts: HostInfo[]) => void): () => void;
  removeHost(hostId: string): Promise<void>;
  pairHost(link: string): Promise<HostResult>;
  takePendingPeer(hostId: string): Promise<PendingPeer | undefined>;
  finishPeer(hostId: string, updateId: string): Promise<void>;
  pickDirectory(title: string): Promise<string | null>;
  /** 路径不是已有的文件夹，或系统打不开时返回 false。 */
  openDirectory(path: string): Promise<boolean>;
  /** 界面语言偏好，以及它解析出的实际语言。 */
  getLanguage(): Promise<LanguageState>;
  setLanguage(preference: LanguagePreference): Promise<LanguageState>;
  getTheme(): Promise<ThemeState>;
  setTheme(change: Partial<ThemePreference>): Promise<ThemeState>;
  importTheme(): Promise<ImportThemeResult | null>;
  /** 把默认主题存成可修改的模板文件。 */
  exportTheme(): Promise<void>;
  removeTheme(id: string): Promise<ThemeState>;
  /** 从源码运行时为 null。 */
  getBackground(): Promise<BackgroundState | null>;
  setBackground(change: BackgroundChange): Promise<BackgroundState | null>;
  installTool(): Promise<BackgroundState | null>;
  /** 主进程加载面板网页时，由 load 取文件内容。远端插件的文件也经同一条加密连接读取。 */
  servePanels(load: (mount: string, path: string) => Promise<Uint8Array<ArrayBuffer>>): void;
}

declare global {
  interface Window {
    tenon?: DesktopBridge;
  }
}
