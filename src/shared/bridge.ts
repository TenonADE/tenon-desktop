// 主进程、preload、渲染层共用的通道名和桥接类型。
// 系统能力的通道一律按 `desktop:<域>:<动作>` 命名；业务消息不走这里，走 MessagePort。

export const Channels = {
  /** 连接当前主机，成功后主进程经 transportPort 送来 MessagePort。 */
  transportOpen: "desktop:transport:open",
  transportPort: "desktop:transport:port",
  hostsList: "desktop:hosts:list",
  hostsPair: "desktop:hosts:pair",
  hostsSelect: "desktop:hosts:select",
} as const;

/** preload 把 MessagePort 转交给页面主世界时用的 window.postMessage 标记。 */
export const TRANSPORT_PORT_MESSAGE = "tenon:transport-port";

/** NDJSON 单行上限（字节），与 daemon 约定一致。 */
export const MAX_LINE_BYTES = 1024 * 1024;

export type TransportOpenResult = { ok: true } | { ok: false; error: string };

export interface HostInfo {
  id: string;
  name: string;
}

export interface Hosts {
  current: HostInfo | null;
  paired: HostInfo[];
  discovered: HostInfo[];
}

export type HostResult = { ok: true; current: HostInfo | null } | { ok: false; error: string };

/**
 * MessagePort 上主进程发往渲染层的帧：
 * - string：daemon 发来的一行 NDJSON（不含换行），主进程不解析；
 * - LinkClosed：socket 已断开，之后该端口不再有数据。
 * 渲染层发往主进程的帧只有 string，即要写给 daemon 的一行。
 */
export type LinkClosed = { link: "closed"; reason: string };
export type PortFrame = string | LinkClosed;

export interface DesktopBridge {
  platform: string;
  openTransport(hostId: string | null, requestId: string): Promise<TransportOpenResult>;
  listHosts(localPort?: number): Promise<Hosts>;
  selectHost(hostId: string | null): Promise<HostResult>;
  pairHost(link: string): Promise<HostResult>;
}

declare global {
  interface Window {
    tenon?: DesktopBridge;
  }
}
