// 经主进程透传的本机 daemon 连接：主进程把 socket 接到 MessagePort，这里只收发行。
import { TRANSPORT_PORT_MESSAGE, type PortFrame } from "../../shared/bridge";
import type { OpenTransport } from "./transport";

function nextPort(signal: AbortSignal): Promise<MessagePort> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const [port] = event.ports;
      if (event.source !== window || event.data !== TRANSPORT_PORT_MESSAGE || !port) return;
      window.removeEventListener("message", onMessage);
      resolve(port);
    };
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", () => window.removeEventListener("message", onMessage));
  });
}

export const openPortTransport: OpenTransport = async (handlers) => {
  const bridge = window.tenon;
  if (!bridge) throw new Error("不在桌面端内运行，无法连接本机 daemon");

  const abort = new AbortController();
  const port = nextPort(abort.signal);
  const result = await bridge.openTransport();
  if (!result.ok) {
    abort.abort();
    throw new Error(result.error);
  }
  const messagePort = await port;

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
};
