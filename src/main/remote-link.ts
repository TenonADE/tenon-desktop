import { hostname } from "node:os";
import {
  ConnectionRejected, MAX_FRAME_BYTES, protectedRecordByteLength, publicKeyOf, SecureChannel,
  type HostPeer,
} from "@tenonade/protocol/connection";
import WebSocket from "ws";
import { t } from "./language";

export interface DaemonLink {
  start(receive: (line: string) => void, closed: (reason: string) => void): void;
  send(line: string): void;
  close(): void;
}

type Target = { pairingLink: string } | { trustedHost: { deviceId: string; publicKey: Uint8Array } };

async function dial(address: string, secretKey: Uint8Array, target: Target, signal: AbortSignal) {
  signal.throwIfAborted();
  const ws = new WebSocket("ws://" + address, {
    perMessageDeflate: false,
    maxPayload: protectedRecordByteLength(MAX_FRAME_BYTES),
    handshakeTimeout: 3000,
  });
  const ready = Promise.withResolvers<HostPeer>();
  const timeout = setTimeout(() => ws.terminate(), 10_000);
  const abort = () => ws.terminate();
  signal.addEventListener("abort", abort, { once: true });
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let onFrame: ((line: string) => void) | undefined;
  let onClose: ((reason: string) => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const clientId = "desktop-" + Buffer.from(publicKeyOf(secretKey)).toString("hex", 0, 12);
  const channel = new SecureChannel({
    send: (bytes) => ws.send(bytes),
    onMessage(receive) {
      function message(data: Buffer, binary: boolean) {
        if (!binary) return ws.terminate();
        receive(data);
      }
      ws.on("message", message);
      return () => ws.off("message", message);
    },
  }, {
    role: "client", staticSecretKey: secretKey, name: hostname(), clientId,
    ...target,
    onReady: ready.resolve,
    onFrame: (bytes) => onFrame?.(utf8.decode(bytes)),
    onError(error) {
      ready.reject(error);
      ws.terminate();
    },
  });
  ws.on("error", abort);
  ws.once("open", () => {
    try {
      channel.start();
    } catch {
      ws.terminate();
    }
  });
  ws.once("close", () => {
    clearInterval(heartbeat);
    channel.close();
    ready.reject(new Error(t("main.remoteClosed")));
    onClose?.(t("main.remoteClosed"));
  });

  try {
    const host = await ready.promise;
    const link: DaemonLink = {
      start(receive, closed) {
        onFrame = receive;
        onClose = closed;
        if (ws.readyState !== WebSocket.OPEN) return closed(t("main.remoteClosed"));
        // Wi-Fi 切换或对端休眠时 TCP 不一定立即报告断开。
        let alive = true;
        ws.on("pong", () => { alive = true; });
        heartbeat = setInterval(() => {
          if (!alive) return ws.terminate();
          alive = false;
          ws.ping();
        }, 15_000);
      },
      send: (line) => channel.sendFrame(Buffer.from(line)),
      close() {
        channel.close();
        ws.terminate();
      },
    };
    return { host, link, address, clientId };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

export async function openRemote(addresses: string[], secretKey: Uint8Array, target: Target, signal: AbortSignal) {
  for (const address of new Set(addresses)) {
    try {
      return await dial(address, secretKey, target, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ConnectionRejected) {
        const reasons = {
          unknown_client: t("main.unknownClient"),
          pairing_expired: t("main.pairingExpired"),
          pairing_used: t("main.pairingUsed"),
          version: t("main.versionIncompatible"),
        };
        throw new Error(reasons[error.reason], { cause: error });
      }
    }
  }
  throw new Error(t("main.secureFailed"));
}
