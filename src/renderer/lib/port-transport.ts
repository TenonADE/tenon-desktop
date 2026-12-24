// 本机和远端都由主进程接到 MessagePort，这里只收发完整的协议帧。
import { TRANSPORT_PORT_MESSAGE, type LinkHeartbeat, type PortFrame, type Route } from "../../shared/bridge";
import { OpenError, type Transport, type TransportHandlers } from "./transport";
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

export async function openPortTransport(hostId: string, handlers: TransportHandlers, route: Route): Promise<Transport> {
  const bridge = window.tenon;
  if (!bridge) throw new Error(t("error.notDesktop"));

  const abort = new AbortController();
  // 多台电脑并发拨号，只接收本次请求的端口。
  const requestId = crypto.randomUUID();
  const port = nextPort(abort.signal, requestId);
  let messagePort: MessagePort;
  try {
    const result = await bridge.openTransport(hostId, requestId, route);
    if (!result.ok) throw new OpenError(result.error, result.failure);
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
    heartbeat: () => messagePort.postMessage({ link: "heartbeat" } satisfies LinkHeartbeat),
    close: () => {
      if (closed) return;
      closed = true;
      messagePort.close();
    },
  };
}
