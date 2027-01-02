// 本机按 NDJSON 分帧，远端由 SecureChannel 交付整帧。两者共用 MessagePort。
//
// 连接生命周期跟随页面（导航、渲染进程退出、销毁时断开）的做法改编自 Paseo 的
// packages/desktop/src/daemon/local-transport.ts：
// Copyright (c) 2025-present Mohamed Boudra，Apache License 2.0。
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { windowsPipe } from "@tenonade/protocol/connection";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { MessageChannelMain, type MessagePortMain, type WebContents } from "electron";
import { failureOf, type HostDirectory } from "./hosts";
import type { DaemonLink } from "./remote-link";
import { Channels, isWsl, LOCAL_HOST, MAX_LINE_BYTES, type LinkClosed, type Route, type TransportOpenResult } from "../shared/bridge";
import { openWsl } from "./wsl";
import { t } from "./language";
import { daemonUpdating, prepareDaemon, startDaemon, tenonHome } from "./local-daemon";

const CONNECT_RETRIES = 10;
const CONNECT_RETRY_DELAY_MS = 200;

export function socketPath(): string {
  if (process.platform === "win32") return windowsPipe(resolve(tenonHome()));
  return join(tenonHome(), "run", "daemon.sock");
}

async function connectOnce(path: string): Promise<Socket> {
  if (process.platform === "win32") {
    // 与 CLI 共用安装包里的校验入口，绝不从连接对端取路径。
    const entry = process.versions.electron && !process.defaultApp
      ? pathToFileURL(join(process.resourcesPath, "daemon/dist/windows.js"))
      : new URL("../../../daemon/dist/windows.js", import.meta.url);
    const { connectWindowsPipe } = await import(/* @vite-ignore */ entry.href);
    return connectWindowsPipe(path);
  }
  return new Promise((resolvePromise, reject) => {
    const socket = connect(path);
    socket.once("connect", () => {
      socket.removeAllListeners("error");
      resolvePromise(socket);
    });
    socket.once("error", reject);
  });
}

function isNotRunning(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ECONNREFUSED";
}

/** 连接本机 daemon；没有在运行就拉起后重试。 */
export async function connectDaemon(): Promise<Socket> {
  await prepareDaemon();
  const path = socketPath();
  try {
    return await connectOnce(path);
  } catch (error) {
    if (!isNotRunning(error)) throw error;
  }
  await startDaemon();
  let lastError: unknown;
  for (let attempt = 0; attempt < CONNECT_RETRIES; attempt++) {
    try {
      return await connectOnce(path);
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, CONNECT_RETRY_DELAY_MS));
    }
  }
  throw lastError;
}

function localLink(socket: Duplex): DaemonLink {
  return {
    start(receive, closed) {
      let pending: Buffer[] = [];
      let pendingBytes = 0;
      socket.on("data", (chunk: Buffer) => {
        let start = 0;
        for (let end = chunk.indexOf(0x0a); end !== -1; end = chunk.indexOf(0x0a, start)) {
          if (pendingBytes + end - start > MAX_LINE_BYTES) return closed(t("main.lineTooLong"));
          pending.push(chunk.subarray(start, end));
          const line = Buffer.concat(pending).toString("utf8");
          pending = [];
          pendingBytes = 0;
          start = end + 1;
          if (line.length > 0) receive(line);
        }
        pending.push(chunk.subarray(start));
        pendingBytes += chunk.length - start;
        if (pendingBytes > MAX_LINE_BYTES) closed(t("main.lineTooLong"));
      });
      socket.on("close", () => closed(t("main.daemonClosed")));
      socket.on("error", (error) => closed(error.message));
    },
    send: (line) => socket.write(line + "\n"),
    close: () => socket.destroy(),
  };
}

type Links = Map<(reason: string) => void, string | undefined>;
const linksByContents = new Map<number, Links>();

function linksOf(contents: WebContents): Links {
  const existing = linksByContents.get(contents.id);
  if (existing) return existing;
  const links: Links = new Map();
  linksByContents.set(contents.id, links);
  const closeAll = () => {
    for (const close of links.keys()) close(t("main.pageLeft"));
  };
  // 连接的生命周期跟随页面：刷新、崩溃、销毁都断开。
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) closeAll();
  });
  contents.on("render-process-gone", closeAll);
  contents.once("destroyed", () => {
    closeAll();
    linksByContents.delete(contents.id);
  });
  return links;
}

export async function pairHost(contents: WebContents, hosts: HostDirectory, link: string) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  const links = linksOf(contents);
  links.set(cancel, undefined);
  try {
    return await hosts.pair(link, abort.signal);
  } finally {
    links.delete(cancel);
  }
}

export async function connectLink(hosts: () => HostDirectory, hostId: string, route: Route, signal: AbortSignal) {
  return hostId === LOCAL_HOST
    ? localLink(await connectDaemon())
    : isWsl(hostId) ? localLink(await openWsl(hostId)) : await hosts().connect(hostId, route, signal);
}

export async function openTransport(
  contents: WebContents, hosts: () => HostDirectory, hostId: string, requestId: string, route: Route,
): Promise<TransportOpenResult> {
  const links = linksOf(contents);
  const abort = new AbortController();
  let link: DaemonLink | undefined;
  let port: MessagePortMain | undefined;
  function close(reason: string) {
    if (abort.signal.aborted) return;
    abort.abort();
    links.delete(close);
    link?.close();
    if (port) {
      const signal: LinkClosed = { link: "closed", reason };
      port.postMessage(signal);
      port.close();
    }
  }
  links.set(close, hostId);
  // 更新可能在拨号期间开始或刚好结束，前后各看一次。
  const updating = hostId === LOCAL_HOST && daemonUpdating();
  try {
    link = await connectLink(hosts, hostId, route, abort.signal);
    if (!link) {
      close(t("main.connectFailed"));
      return { ok: false, error: t("main.connectFailed"), failure: "unavailable" };
    }
    if (abort.signal.aborted || contents.isDestroyed()) {
      link.close();
      return { ok: false, error: t("main.portClosed") };
    }
    const { port1, port2 } = new MessageChannelMain();
    port = port1;
    port.on("message", ({ data }) => {
      if (abort.signal.aborted) return;
      if (data?.link === "heartbeat") return link?.heartbeat?.();
      if (typeof data !== "string") return;
      if (Buffer.byteLength(data) > MAX_LINE_BYTES) return close(t("main.frameTooLong"));
      try {
        link?.send(data);
      } catch {
        close(t("main.sendFailed"));
      }
    });
    port.on("close", () => close(t("main.portClosed")));
    port.start();
    contents.postMessage(Channels.transportPort, requestId, [port2]);
    link.start((line) => port1.postMessage(line), close);
    return { ok: true };
  } catch (error) {
    close(t("main.connectFailed"));
    if (updating || (hostId === LOCAL_HOST && daemonUpdating())) return { ok: false, error: t("main.daemonUpdating"), failure: "updating" };
    return {
      ok: false, error: error instanceof Error ? error.message : t("main.connectFailed"),
      failure: failureOf(error),
    };
  }
}

export function closeLinks(reason: string, hostId?: string): void {
  for (const links of linksByContents.values()) {
    for (const [close, id] of links) if (hostId === undefined || hostId === id) close(reason);
  }
}
