// 本机和远端都由主进程接到 MessagePort，这里只收发完整的协议帧。
import { TRANSPORT_PORT_MESSAGE, type PortFrame } from "../../shared/bridge";
import type { Transport, TransportHandlers } from "./transport";
import { t } from "../i18n";

function nextPort(signal: AbortSignal, requestId: string): Promise<MessagePort> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const [port] = event.ports;
      if (event.source !== window || event.data?.type !== TRANSPORT_PORT_MESSAGE ||
        event.data.requestId !== requestId || !port) return;
      window.removeEventListener("message", onMessage);
      resolve(port);
    };
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", () => window.removeEventListener("message", onMessage));
  });
}

export async function openPortTransport(hostId: string | null, handlers: TransportHandlers): Promise<Transport> {
  const bridge = window.tenon;
  if (!bridge) throw new Error(t("error.notDesktop"));

  const abort = new AbortController();
  // 切换主机时旧连接可能还在拨号，只接收本次请求的端口。
  const requestId = crypto.randomUUID();
  const port = nextPort(abort.signal, requestId);
  let messagePort: MessagePort;
  try {
    const result = await bridge.openTransport(hostId, requestId);
    if (!result.ok) throw new Error(result.error);
    messagePort = await port;
  } finally {
    abort.abort();
  }

  let closed = false;
  messagePort.onmessage = (event: MessageEvent<PortFrame>) => {
    if (closed) return;
    const frame = event.data;
    if (typeof frame === "string") return handlers.onLine(frame);
    closed = true;
    messagePort.close();
    handlers.onClose(frame.reason);
  };

  return {
    send: (line) => messagePort.postMessage(line),
    close: () => {
      if (closed) return;
      closed = true;
      messagePort.close();
    },
  };
}
