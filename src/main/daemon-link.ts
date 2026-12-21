// 本机按 NDJSON 分帧，远端由 SecureChannel 交付整帧。两者共用 MessagePort。
//
// 连接生命周期跟随页面（导航、渲染进程退出、销毁时断开）的做法改编自 Paseo 的
// packages/desktop/src/daemon/local-transport.ts：
// Copyright (c) 2025-present Mohamed Boudra，Apache License 2.0。
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { connect, type Socket } from "node:net";
import { app, MessageChannelMain, type MessagePortMain, type WebContents } from "electron";
import type { HostDirectory } from "./hosts";
import type { DaemonLink } from "./remote-link";
import { Channels, MAX_LINE_BYTES, type LinkClosed, type TransportOpenResult } from "../shared/bridge";
import { t } from "./language";

const START_TIMEOUT_MS = 15_000;
const CONNECT_RETRIES = 10;
const CONNECT_RETRY_DELAY_MS = 200;

export function tenonHome(): string {
  return process.env.TENON_HOME ?? join(homedir(), ".tenon");
}

export function socketPath(): string {
  return join(tenonHome(), "run", "daemon.sock");
}

/** 开发期默认用 desktop 仓库旁边的 daemon 构建产物。 */
export function daemonEntry(): string {
  return process.env.TENON_DAEMON_ENTRY ?? resolve(app.getAppPath(), "../daemon/dist/cli.js");
}

function connectOnce(path: string): Promise<Socket> {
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

let starting: Promise<void> | null = null;

/** `node <entry> daemon start --detach`：daemon 就绪后父进程才退出。多次调用共用同一次启动。 */
function startDaemon(): Promise<void> {
  starting ??= new Promise<void>((resolvePromise, reject) => {
    const entry = daemonEntry();
    // daemon 用独立的 Node 运行，不借 Electron 自带的 Node。
    const child = spawn("node", [entry, "daemon", "start", "--detach"], {
      stdio: ["ignore", "ignore", "pipe"],
      env: process.env,
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2000);
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(t("main.daemonTimeout", { entry })));
    }, START_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(t("main.daemonSpawn", { entry, error: error.message })));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise();
      else reject(new Error(t("main.daemonExit", { code: String(code), detail: stderr.trim() || entry })));
    });
  }).finally(() => {
    starting = null;
  });
  return starting;
}

/** 连接本机 daemon；没有在运行就拉起后重试。 */
export async function connectDaemon(): Promise<Socket> {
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

function localLink(socket: Socket): DaemonLink {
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

const linksByContents = new Map<number, Set<(reason: string) => void>>();

function linksOf(contents: WebContents): Set<(reason: string) => void> {
  const existing = linksByContents.get(contents.id);
  if (existing) return existing;
  const links = new Set<(reason: string) => void>();
  linksByContents.set(contents.id, links);
  const closeAll = () => {
    for (const close of [...links]) close(t("main.pageLeft"));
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
  links.add(cancel);
  try {
    return await hosts.pair(link, abort.signal);
  } finally {
    links.delete(cancel);
  }
}

export async function openTransport(
  contents: WebContents, hosts: HostDirectory, hostId: string | null, requestId: string,
): Promise<TransportOpenResult> {
  if (hostId !== hosts.selected) return { ok: false, error: t("main.hostSwitched") };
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
  links.add(close);
  try {
    link = hostId === null
      ? localLink(await connectDaemon())
      : await hosts.connect(hostId, abort.signal);
    if (abort.signal.aborted || contents.isDestroyed() || hosts.selected !== hostId) {
      link.close();
      return { ok: false, error: t("main.leftHost") };
    }
    const { port1, port2 } = new MessageChannelMain();
    port = port1;
    port.on("message", ({ data }) => {
      if (typeof data !== "string" || abort.signal.aborted) return;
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
    return { ok: false, error: error instanceof Error ? error.message : t("main.connectFailed") };
  }
}

export function closeAllLinks(reason: string): void {
  for (const links of linksByContents.values()) {
    for (const close of [...links]) close(reason);
  }
}
