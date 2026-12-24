import type { OpenFailure, Route } from "../../shared/bridge";

// 协议客户端和底层连接之间的接口。每条连接传的是 NDJSON 的一行（不含换行）。

export interface TransportHandlers {
  onLine(line: string): void;
  /** 连接断开；之后不会再收到 onLine。 */
  onClose(reason: string): void;
}

export interface Transport {
  send(line: string): void;
  /** 双方协商到心跳后调用，由底层定时发 Ping 并发现断线。 */
  heartbeat?(): void;
  close(): void;
}

export class OpenError extends Error {
  constructor(message: string, readonly failure?: OpenFailure) {
    super(message);
  }
}

/** 用一条途径建立新连接。失败时抛错，由客户端负责重试。 */
export type OpenTransport = (handlers: TransportHandlers, route: Route) => Promise<Transport>;
