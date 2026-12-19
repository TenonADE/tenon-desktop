// 协议客户端和底层连接之间的接口。每条连接传的是 NDJSON 的一行（不含换行）。

export interface TransportHandlers {
  onLine(line: string): void;
  /** 连接断开；之后不会再收到 onLine。 */
  onClose(reason: string): void;
}

export interface Transport {
  send(line: string): void;
  close(): void;
}

/** 建立一条新连接。失败时抛错，由客户端负责重试。 */
export type OpenTransport = (handlers: TransportHandlers) => Promise<Transport>;
