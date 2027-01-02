import type { HostRoutes, LogStatus } from "@tenonade/protocol";
import type { FeedbackClient, FeedbackSubmission } from "@tenonade/protocol/feedback";
import type { RendererLog } from "./logging";
import type { UpdateChannel } from "./version";
import type { LanguagePreference, LanguageState } from "./i18n";
import type { ThemePreference } from "./theme";
import type { WatchHost } from "./notification-monitor";

// 主进程、preload、渲染层共用的通道名和桥接类型。
// 系统能力的通道一律按 `desktop:<域>:<动作>` 命名；业务消息不走这里，走 MessagePort。

export const Channels = {
  notify: "desktop:notifications:show",
  notificationClick: "desktop:notifications:open",
  badge: "desktop:notifications:badge",
  windowVisible: "desktop:window:visible",
  sleep: "desktop:window:sleep",
  prepareSleep: "desktop:window:prepare",
  resume: "desktop:window:resume",
  subscribed: "desktop:window:subscribed",
  log: "desktop:logs:record",
  logStatus: "desktop:logs:status",
  logStopped: "desktop:logs:stopped",
  /** 按电脑独立连接，成功后主进程经 transportPort 送来 MessagePort。 */
  transportOpen: "desktop:transport:open",
  transportPort: "desktop:transport:port",
  hostsList: "desktop:hosts:list",
  hostsPair: "desktop:hosts:pair",
  wslList: "desktop:wsl:list",
  wslConnect: "desktop:wsl:connect",
  wslAgent: "desktop:wsl:agent",
  hostsPendingPeer: "desktop:hosts:pending-peer",
  hostsFinishPeer: "desktop:hosts:finish-peer",
  /** 电脑推送了最新地址。 */
  hostsSaveRoutes: "desktop:hosts:save-routes",
  hostsRemove: "desktop:hosts:remove",
  hostsChanged: "desktop:hosts:changed",
  cache: "desktop:cache:access",
  dialogSaveArtifact: "desktop:dialog:save-artifact",
  /** 选本地目录，例如安装插件。取消时返回 null。 */
  dialogPickDirectory: "desktop:dialog:pick-directory",
  /** 在访达或资源管理器里打开本机的文件夹。 */
  shellOpenDirectory: "desktop:shell:open-directory",
  loadExternalImage: "desktop:image:external",
  languageGet: "desktop:language:get",
  languageSet: "desktop:language:set",
  themeGet: "desktop:theme:get",
  themeSet: "desktop:theme:set",
  /** 本机后台服务的运行方式和命令行工具，只有安装版可用。 */
  updates: "desktop:updates:run",
  backgroundGet: "desktop:background:get",
  backgroundSet: "desktop:background:set",
  backgroundInstallTool: "desktop:background:install-tool",
  agentSetup: "desktop:agent:setup",
  agentInstall: "desktop:agent:install",
  agentCancelInstall: "desktop:agent:cancel-install",
  agentLogin: "desktop:agent:login",
  onboardedGet: "desktop:onboarded:get",
  onboardedSet: "desktop:onboarded:set",
  feedbackClient: "desktop:feedback:client",
  feedbackLogs: "desktop:feedback:logs",
  feedbackCompress: "desktop:feedback:compress",
  feedbackCancelCompress: "desktop:feedback:cancel-compress",
  feedbackSend: "desktop:feedback:send",
  feedbackSendFile: "desktop:feedback:send-file",
  /** 主进程报告某个附件压缩或上传到了百分之几。 */
  feedbackProgress: "desktop:feedback:progress",
  /** 主进程向渲染层要面板网页的一个文件，渲染层用同一通道送回。 */
  panelAsset: "desktop:panel:asset",
  artifactEscape: "desktop:artifact:escape",
  artifactAsset: "desktop:artifact:asset",
  capturePreview: "desktop:artifact:preview",
  cancelPreview: "desktop:artifact:cancel-preview",
} as const;

/** 面板网页的地址是 tenon-panel://<每次打开随机的 ID>/<插件目录内的路径>。 */
export const PANEL_SCHEME = "tenon-panel";
export const ARTIFACT_SCHEME = "tenon-artifact";

export interface ArtifactAsset {
  body: Uint8Array<ArrayBuffer>;
  mimeType: string;
}

/** preload 把 MessagePort 转交给页面主世界时用的 window.postMessage 标记。 */
export const TRANSPORT_PORT_MESSAGE = "tenon:transport-port";

/** NDJSON 单行上限（字节），与 daemon 约定一致。 */
export const MAX_LINE_BYTES = 1024 * 1024;

/** 到一台电脑的途径，越靠前越优先。 */
export const ROUTES = ["direct", "relay"] as const;
export type Route = (typeof ROUTES)[number];

/**
 * 连不上的原因：
 * - unreachable：所有地址都连不上；
 * - relayUnreachable：连不上 relay；
 * - relayLimited：relay 的连接太多或太频繁，至少隔 1 分钟再试；
 * - relayUnsupported：relay 不支持这个版本，重试也不会变；
 * - offline：relay 能连上，但电脑不在线或没有应答；
 * - handshake：能连上，但没有完成握手。
 */
export type DialFailure = "unreachable" | "relayUnreachable" | "relayLimited" | "relayUnsupported" | "offline" | "handshake";

/**
 * 另外几种不属于网络问题：
 * - unavailable：没有这条途径；
 * - rejected：对方不再信任本机，停止重连，等重新配对；
 * - incompatible：版本不兼容，隔较长时间再试，任一端更新后自动恢复；
 * - updating：本机后台服务正在更新，换好后就能连上。
 */
export type OpenFailure = DialFailure | "unavailable" | "rejected" | "incompatible" | "updating";

export type TransportOpenResult = { ok: true } | { ok: false; error: string; failure?: OpenFailure };

/** 远端 ID 是配对时核验的公钥，本机 Unix socket 单独保留一个键。 */
export const LOCAL_HOST = "local";
// WSL 环境按发行版和 Linux 数据目录的设备 ID 区分，和配对电脑的公钥分开。
export const isWsl = (id: string) => id.startsWith("wsl:");

/** 缓存文件名只由主进程生成。正文与续传位置共用一份快照。 */
export type CacheEntry = "list" | "usage" | { sessionId: string };
export type CacheRequest =
  | { hostId: string; entry: CacheEntry; write?: string }
  | { hostId: string; keep: string[] }
  | { hostId: string; forget: true };

export interface HostInfo {
  id: string;
  name: string;
}

/** 一次配对，或地址、relay 的更新。只有新邀请的首次尝试可以恢复出站。 */
export interface PendingPeer extends HostInfo {
  updateId: string;
  deviceId: string;
  /** 只能经 relay 连接时为空。 */
  addresses: string[];
  relay?: HostRoutes["relay"];
  restoreOutbound: boolean;
  /** 只刷新地址时已知用户身份，不再向对方请求绑定。 */
  pairedClientId?: string;
}

export type HostResult = { ok: true; host: HostInfo; warning?: string } | { ok: false; error: string };

/**
 * MessagePort 上主进程发往渲染层的帧：
 * - string：daemon 发来的一行 NDJSON（不含换行），主进程不解析；
 * - LinkClosed：socket 已断开，之后该端口不再有数据。
 * 渲染层发往主进程的帧：
 * - string：要写给 daemon 的一行；
 * - LinkHeartbeat：双方协商到了心跳，由主进程计时，窗口在后台时不会被降频。
 */
export type LinkClosed = { link: "closed"; reason: string };
export type PortFrame = string | LinkClosed;
export type LinkHeartbeat = { link: "heartbeat" };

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

export type InstallMethod = "script" | "brew" | "npm";

export interface InstallOption {
  method: InstallMethod;
  command: string;
  /** 这台电脑上有没有这种安装方式要用的程序。 */
  available: boolean;
}

export interface AgentSetup {
  options: InstallOption[];
  guide: string;
}

/** network 表示连不上下载地址，detail 是末尾几行输出。 */
export type InstallResult = { ok: true } | { ok: false; reason: "cancelled" | "network" | "failed"; detail?: string };

/** 最近 24 小时的本机日志，gzip 压缩的 JSONL。没有内容时省略。 */
export interface LocalLogs {
  desktop?: Uint8Array | undefined;
  daemon?: Uint8Array | undefined;
}

/** network 没连上；busy 提交得太频繁；full 服务端暂时存不下附件。 */
export type FeedbackFailure = "network" | "busy" | "full" | "failed";
export type FeedbackResult = { ok: true } | { ok: false; reason: FeedbackFailure };

/** 压缩后的录屏。large 表示压完仍然超过上限。 */
export type CompressResult = Uint8Array | "large" | "failed";

export interface SessionNotification {
  seq: number;
  hostId: string;
  sessionId: string;
  title: string;
  body: string;
}

export interface DesktopBridge {
  cache(request: CacheRequest): Promise<string | undefined>;
  onSleep(listener: (generation: number) => void): void;
  prepareSleep(generation: number, hosts: WatchHost[]): Promise<boolean>;
  sleep(generation: number, state?: string): void;
  resume(): Promise<string | undefined>;
  subscribed(hostId: string): void;
  onWindowVisibility(listener: (visible: boolean) => void): void;
  notify(notice: SessionNotification): void;
  onNotificationClick(listener: (sessionId: string, hostId: string) => void): void;
  /** null 关闭通知，0 只清空角标，仍然接收通知。 */
  setBadge(count: number | null): void;
  log(event: RendererLog): void;
  logStatus(action?: boolean | "clear"): Promise<LogStatus>;
  onLogStopped(listener: () => void): void;
  updates(request: UpdateRequest, progress?: (percent: number) => void): Promise<UpdateState>;
  platform: string;
  openTransport(hostId: string, requestId: string, route: Route): Promise<TransportOpenResult>;
  listHosts(): Promise<HostInfo[]>;
  onHostsChanged(listener: (hosts: HostInfo[]) => void): () => void;
  removeHost(hostId: string): Promise<void>;
  pairHost(link: string): Promise<HostResult>;
  listWsl(): Promise<string[]>;
  connectWsl(distro: string): Promise<HostResult>;
  wslAgent(hostId: string, harness: "codex" | "claude", action: "install" | "login"): Promise<void>;
  /** peerRelay 表示本机 daemon 能保存其他电脑的 relay，第一次支持时会补一次登记。 */
  takePendingPeer(hostId: string, peerRelay: boolean): Promise<PendingPeer | undefined>;
  finishPeer(hostId: string, updateId: string, peerRelay: boolean): Promise<void>;
  /** 用电脑推送的地址替换已保存的。direct 表示当前是直连，正在用的地址会保留。返回地址或 relay 有没有变。 */
  saveRoutes(hostId: string, routes: HostRoutes, direct: boolean): Promise<boolean>;
  saveArtifact(title: string, data: Uint8Array): Promise<void>;
  pickDirectory(title: string): Promise<string | null>;
  /** 路径不是已有的文件夹，或系统打不开时返回 false。 */
  openDirectory(path: string): Promise<boolean>;
  loadExternalImage(url: string): Promise<Uint8Array | null>;
  /** 界面语言偏好，以及它解析出的实际语言。 */
  getLanguage(): Promise<LanguageState>;
  setLanguage(preference: LanguagePreference): Promise<LanguageState>;
  getTheme(): Promise<ThemePreference>;
  setTheme(change: Partial<ThemePreference>): Promise<ThemePreference>;
  /** 从源码运行时为 null。 */
  getBackground(): Promise<BackgroundState | null>;
  setBackground(change: BackgroundChange): Promise<BackgroundState | null>;
  installTool(): Promise<BackgroundState | null>;
  /** 这个 Agent 有哪些安装方式，以及官方说明的地址。 */
  agentSetup(harness: string): Promise<AgentSetup>;
  /** 在后台安装，装完才返回。同一个 Agent 正在安装时返回同一次的结果。systemProxy 是“使用系统代理”的当前取值。 */
  installAgent(harness: string, method: InstallMethod, systemProxy: boolean): Promise<InstallResult>;
  cancelInstall(harness: string): Promise<void>;
  /** 打开系统终端并运行这个 Agent 的登录命令。 */
  loginAgent(harness: string, systemProxy: boolean): Promise<void>;
  /** 引导是否走过，没有记录时为 undefined。存在 settings.json 的 onboarded。 */
  getOnboarded(): Promise<boolean | undefined>;
  setOnboarded(value: boolean): Promise<void>;
  /** 反馈里附带的 App 版本和系统。 */
  feedbackClient(): Promise<FeedbackClient>;
  /** 桌面端的日志总是读取，daemon 表示要不要本机后台服务的。 */
  feedbackLogs(daemon: boolean): Promise<LocalLogs>;
  /** 压缩录屏，id 是附件的 ID。只在 macOS 上可用。 */
  compressVideo(id: string, file: File, progress: (percent: number) => void): Promise<CompressResult>;
  cancelCompress(id: string): Promise<void>;
  /** 提交反馈的文字和附件清单。id 不变时重复提交不会多出一条。 */
  sendFeedback(id: string, submission: FeedbackSubmission): Promise<FeedbackResult>;
  sendFeedbackFile(id: string, fileId: string, data: Uint8Array, progress: (percent: number) => void): Promise<FeedbackResult>;
  /** 主进程加载面板网页时，由 load 取文件内容。远端插件的文件也经同一条加密连接读取。 */
  servePanels(load: (mount: string, path: string) => Promise<Uint8Array<ArrayBuffer>>): void;
  capturePreview(url: string, width: number, height: number): Promise<Uint8Array<ArrayBuffer> | null>;
  cancelPreview(url: string): void;
  onArtifactEscape(listener: () => void): () => void;
  serveArtifacts(load: (openId: string, path: string) => Promise<ArtifactAsset | null>): void;
}

declare global {
  interface Window {
    tenon?: DesktopBridge;
  }
}
