import type { HostRoutes } from "@tenonade/protocol";
import type { LanguageState } from "./i18n";
import type { HostInfo, OpenFailure, Route, SessionNotification } from "./bridge";

/** 交接只传归属和水位，不传正文、附件或待发命令。 */
export interface WatchHost extends HostInfo {
  shown: boolean;
  agents: string[];
  readSeq: Record<string, number>;
  queued: string[];
}

export interface Monitor {
  ready: Promise<boolean>;
  /** 交接期间可能又有断线、队列推进等变化，销毁前最后确认。 */
  activate(): boolean;
  /** 页面接回订阅后，等已经进入审批防抖的提示核对完。 */
  drain(): Promise<void>;
  stop(): void;
}

export type StartMonitor = (hosts: WatchHost[], options: {
  language: LanguageState;
  open(id: string, route: Route, receive: (line: string) => void, closed: (reason: string) => void): Promise<{
    send(line: string): void;
    heartbeat?(): void;
    close(): void;
  } | undefined>;
  failure(error: unknown): OpenFailure | undefined;
  routes(id: string, routes: HostRoutes, direct: boolean): boolean;
  notify(notice: SessionNotification): void;
  badge(count: number): void;
  forget(hostId: string, deleted?: string[]): void;
  wake(): void;
}) => Monitor;
