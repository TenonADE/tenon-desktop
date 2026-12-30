import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostname } from "node:os";
import {
  ConnectionRejected, MAX_FRAME_BYTES, protectedRecordByteLength, publicKeyOf, SecureChannel,
  parsePairingLink, type DialDirect, type DirectTransport, type HostPeer, type PairingRelay,
} from "@tenonade/protocol/connection";
import WebSocket from "ws";
import type { DialFailure } from "../shared/bridge";
import { t } from "./language";

export interface DaemonLink {
  start(receive: (line: string) => void, closed: (reason: string) => void): void;
  send(line: string): void;
  /** 双方协商到心跳后改用加密通道里的 Ping，WebSocket 的 ping 穿不过 relay。本机连接没有。 */
  heartbeat?(): void;
  close(): void;
}

type Target = { pairingLink: string } | { trustedHost: { deviceId: string; publicKey: Uint8Array } };

/** 越靠后越能说明问题。几个地址都失败时取最靠后的。 */
const FAILURES: DialFailure[] = ["unreachable", "relayUnreachable", "relayLimited", "relayUnsupported", "offline", "handshake"];

export class DialError extends Error {
  constructor(readonly failure: DialFailure) {
    super(t(`main.dial.${failure}`));
  }
}

/** relay 拒绝时也会先打开连接，再给出关闭码，见 `../relay/docs/protocol.md`。 */
const CLOSE_CODES: Record<number, DialFailure> = {
  4404: "offline", 4408: "offline", 4406: "relayUnsupported", 4430: "relayLimited",
};

/** 系统设置里的电脑名称。没设主机名的 Mac，hostname 会是 IP。 */
function computerName() {
  const { stdout } = spawnSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 1000 });
  return stdout?.trim() || hostname();
}

export const clientIdOf = (secretKey: Uint8Array) => "desktop-" + Buffer.from(publicKeyOf(secretKey)).toString("hex", 0, 12);

/** 开始连接。opened 在打开时完成，打不开时给出原因。closed 在关闭后给出关闭码。 */
function open(url: string, protocols: string[], handshakeTimeout: number, unreachable: DialFailure) {
  const ws = new WebSocket(url, protocols, {
    perMessageDeflate: false, maxPayload: protectedRecordByteLength(MAX_FRAME_BYTES), handshakeTimeout,
  });
  let failure = unreachable;
  ws.on("unexpected-response", (_request, { statusCode }) => {
    if (statusCode === 429) failure = "relayLimited";
    ws.terminate();
  });
  ws.on("error", () => ws.terminate());
  const closed = new Promise<number>((resolve) => ws.once("close", resolve));
  const opened = new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    void closed.then(() => reject(new DialError(failure)));
  });
  return { ws, opened, closed };
}

/** 在刚打开的连接上完成加密握手。 */
async function handshake(ws: WebSocket | DirectTransport, closed: Promise<number>, secretKey: Uint8Array, target: Target) {
  const ready = Promise.withResolvers<HostPeer>();
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let onFrame: ((line: string) => void) | undefined;
  const channel = new SecureChannel(ws instanceof WebSocket ? {
    send: (bytes) => ws.send(bytes),
    onMessage(receive) {
      function message(data: Buffer, binary: boolean) {
        if (!binary) return ws.terminate();
        receive(data);
      }
      ws.on("message", message);
      return () => ws.off("message", message);
    },
  } : ws, {
    role: "client", staticSecretKey: secretKey, name: computerName(), clientId: clientIdOf(secretKey),
    ...target,
    onReady: ready.resolve,
    onFrame: (bytes) => onFrame?.(utf8.decode(bytes)),
    onError(error) {
      ready.reject(error);
      ws.terminate();
    },
  });
  void closed.then((code) => {
    channel.close();
    ready.reject(new DialError(CLOSE_CODES[code] ?? "handshake"));
  });
  // 对方只给已连上的连接 10 秒，等太久会耽误排在后面的。
  const timeout = setTimeout(() => ws.terminate(), 5000);
  try {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        channel.start();
      } catch {
        ws.terminate();
      }
    }
    const host = await ready.promise;
    const link: DaemonLink = {
      start(receive, onClose) {
        // Wi-Fi 切换或对端休眠时 TCP 不一定立即报告断开。
        let ping: NodeJS.Timeout | undefined;
        if (ws instanceof WebSocket) {
          let alive = true;
          ws.on("pong", () => { alive = true; });
          ping = setInterval(() => {
            if (!alive) return ws.terminate();
            alive = false;
            ws.ping();
          }, 15_000);
        }
        let silence: NodeJS.Timeout | undefined;
        onFrame = (line) => {
          silence?.refresh();
          receive(line);
        };
        // 时间由协议规定，见 `../protocol/docs/compatibility.md` 的“心跳”。
        link.heartbeat = () => {
          clearInterval(ping);
          clearTimeout(silence);
          ping = setInterval(() => link.send(JSON.stringify({ type: "Ping" })), 15_000);
          silence = setTimeout(() => ws.terminate(), 45_000);
        };
        void closed.then(() => {
          clearInterval(ping);
          clearTimeout(silence);
          onClose(t("main.remoteClosed"));
        });
      },
      send: (line) => channel.sendFrame(Buffer.from(line)),
      close() {
        channel.close();
        ws.terminate();
      },
    };
    return { host, link };
  } finally {
    clearTimeout(timeout);
  }
}

// 本机 App 自带的版本和源码目录都使用同一套原生拨号器。绝不从远端下发路径加载代码。
async function nativeDirect(): Promise<DialDirect | undefined> {
  const entry = process.versions.electron && !process.defaultApp
    ? pathToFileURL(join(process.resourcesPath, "daemon/dist/api/direct-client.js"))
    : new URL("../../../daemon/dist/api/direct-client.js", import.meta.url);
  try {
    return (await import(/* @vite-ignore */ entry.href)).dialDirect;
  } catch {
    // 未装原生模块的开发环境仍可以用基础中继。
    return;
  }
}

type Routes = { addresses: string[]; relay?: PairingRelay };
type Connected = { host: HostPeer; link: DaemonLink; address?: string };

/** 首次配对同时准备直连和信令，握手严格串行。重连由渲染层把直连（含打洞）和 relay 一起拨。 */
export async function openRemote(
  { addresses, relay }: Routes, secretKey: Uint8Array, target: Target, signal: AbortSignal,
  route: "auto" | "direct" | "relay" = "auto",
): Promise<Connected> {
  signal.throwIfAborted();
  const inviting = route === "auto" && relay && "pairingLink" in target;
  if (inviting) {
    try {
      // 配对只需要电脑身份，信令握手后立即返回。业务连接用新身份协商直连。
      return await openSockets({ addresses, relay }, secretKey, target, signal, "/signal");
    } catch (error) {
      if (error instanceof ConnectionRejected && error.reason === "pairing_used" && "pairingLink" in target) {
        const { deviceId, publicKey } = parsePairingLink(target.pairingLink);
        try { return await openSockets({ addresses, relay }, secretKey, { trustedHost: { deviceId, publicKey } }, signal); }
        catch { signal.throwIfAborted(); throw error; }
      }
      if (!(error instanceof DialError) || error.failure === "relayLimited") throw error;
    }
  } else if (route !== "relay" && addresses.length) {
    try {
      return await openSockets({ addresses }, secretKey, target, signal);
    } catch (error) {
      if (!relay || !(error instanceof DialError)) throw error;
    }
  }
  if (!relay) throw new DialError("unreachable");
  if (route !== "relay" && !inviting) {
    const dial = await nativeDirect();
    signal.throwIfAborted();
    try {
      const ws = await dial?.(relay, { name: computerName(), staticSecretKey: secretKey, clientId: clientIdOf(secretKey) },
        target, host => { target = { trustedHost: host }; }, signal);
      if (ws) {
        const cancel = () => ws.terminate();
        signal.addEventListener("abort", cancel, { once: true });
        try {
          if (signal.aborted) cancel();
          signal.throwIfAborted();
          return await handshake(ws, ws.closed, secretKey, target);
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      // 安装包的协议模块独立加载，不和 App 共享类对象。
      if (error instanceof Error && error.name === "ConnectionRejected" && "reason" in error) {
        throw new ConnectionRejected(error.reason as ConnectionRejected["reason"]);
      }
      if (error instanceof Error && error.message === "RelayLimited") throw new DialError("relayLimited");
      if (!(error instanceof DialError)) throw error;
    }
    signal.throwIfAborted();
    if (route === "direct") throw new DialError("unreachable");
  }
  const fallback = (as: Target) => openSockets({ addresses: [], relay }, secretKey, as, signal);
  try {
    return await fallback(target);
  } catch (error) {
    // 一次性邀请可能已在信令握手中消耗，回复却丢了。只用相同公钥核对已配对身份。
    if ("pairingLink" in target && error instanceof ConnectionRejected && error.reason === "pairing_used") {
      const { deviceId, publicKey } = parsePairingLink(target.pairingLink);
      try { return await fallback({ trustedHost: { deviceId, publicKey } }); }
      catch { signal.throwIfAborted(); }
    }
    throw error;
  }
}

/** 多个候选并发打开，只有排到的那条连接会使用邀请。 */
async function openSockets({ addresses, relay }: Routes, secretKey: Uint8Array, target: Target, signal: AbortSignal, path = "/client") {
  signal.throwIfAborted();
  const candidates = [
    ...[...new Set(addresses)].map((address) => ({ address, ...open("ws://" + address, [], 5000, "unreachable") })),
    // relay 最多等电脑 10 秒，之后才给出原因。
    ...(relay ? [{ address: undefined, ...open(relay.url + path, ["tenon-relay.v1", relay.routeId], 15_000, "relayUnreachable") }] : []),
  ];
  const done = Promise.withResolvers<Awaited<ReturnType<typeof handshake>> & { address?: string }>();
  let settled = false;
  let winner: WebSocket | undefined;
  let failure: DialFailure = "unreachable";
  let turn = Promise.resolve();
  const abort = () => {
    settled = true;
    done.reject(signal.reason);
  };
  signal.addEventListener("abort", abort, { once: true });

  async function attempt({ ws, closed, address }: (typeof candidates)[number]) {
    if (settled) return;
    try {
      const connected = await handshake(ws, closed, secretKey, target);
      if (settled) return connected.link.close();
      settled = true;
      winner = ws;
      done.resolve({ ...connected, address });
    } catch (error) {
      ws.terminate();
      if (error instanceof ConnectionRejected) {
        settled = true;
        done.reject(error);
      } else failed(error);
    }
  }
  function failed(error: unknown) {
    const next = error instanceof DialError ? error.failure : "handshake";
    if (failure !== "relayLimited" && (next === "relayLimited" || FAILURES.indexOf(next) > FAILURES.indexOf(failure))) failure = next;
  }
  void Promise.all(candidates.map((candidate) =>
    candidate.opened.then(() => turn = turn.then(() => attempt(candidate)), failed),
  )).then(() => done.reject(new DialError(failure)));

  try {
    return await done.promise;
  } finally {
    signal.removeEventListener("abort", abort);
    for (const { ws } of candidates) if (ws !== winner) ws.terminate();
  }
}
