// 连接本机 daemon 的 Unix socket，并把字节流按行透传到渲染层的 MessagePort。
// 主进程只负责分帧（NDJSON，单行上限 1 MiB），不解析业务消息。
//
// 连接生命周期跟随页面（导航、渲染进程退出、销毁时断开）的做法改编自 Paseo 的
// packages/desktop/src/daemon/local-transport.ts：
// Copyright (c) 2025-present Mohamed Boudra，Apache License 2.0。
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { connect, type Socket } from "node:net";
import { app, MessageChannelMain, type MessagePortMain, type WebContents } from "electron";
import { Channels, MAX_LINE_BYTES, type LinkClosed, type TransportOpenResult } from "../shared/bridge";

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
      reject(new Error(`daemon 启动超时（${entry}）`));
    }, START_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`无法运行 node ${entry}：${error.message}`));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise();
      else reject(new Error(`daemon 启动失败（退出码 ${code}）：${stderr.trim() || entry}`));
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

/** 把 socket 和 MessagePort 双向接起来。任一端断开都关闭另一端；返回主动关闭的函数。 */
export function pipeSocketToPort(
  socket: Socket,
  port: MessagePortMain,
  onClosed: () => void,
): (reason: string) => void {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let closed = false;

  const close = (reason: string) => {
    if (closed) return;
    closed = true;
    const signal: LinkClosed = { link: "closed", reason };
    try {
      port.postMessage(signal);
    } catch {
      // 对端已经关闭时无需通知。
    }
    port.close();
    socket.destroy();
    onClosed();
  };

  socket.on("data", (chunk: Buffer) => {
    let start = 0;
    for (let end = chunk.indexOf(0x0a); end !== -1; end = chunk.indexOf(0x0a, start)) {
      if (pendingBytes + end - start > MAX_LINE_BYTES) return close("daemon 发送的单行超过 1 MiB");
      pending.push(chunk.subarray(start, end));
      const line = Buffer.concat(pending).toString("utf8");
      pending = [];
      pendingBytes = 0;
      start = end + 1;
      if (line.length > 0) port.postMessage(line);
    }
    pending.push(chunk.subarray(start));
    pendingBytes += chunk.length - start;
    if (pendingBytes > MAX_LINE_BYTES) close("daemon 发送的单行超过 1 MiB");
  });
  socket.on("close", () => close("daemon 连接已断开"));
  socket.on("error", (error) => close(error.message));

  port.on("message", ({ data }) => {
    if (typeof data !== "string" || closed) return;
    if (Buffer.byteLength(data) > MAX_LINE_BYTES) return close("发往 daemon 的单行超过 1 MiB");
    socket.write(`${data}\n`);
  });
  port.on("close", () => close("渲染层已关闭端口"));
  port.start();

  return close;
}

const linksByContents = new Map<number, Set<(reason: string) => void>>();

function linksOf(contents: WebContents): Set<(reason: string) => void> {
  const existing = linksByContents.get(contents.id);
  if (existing) return existing;
  const links = new Set<(reason: string) => void>();
  linksByContents.set(contents.id, links);
  const closeAll = () => {
    for (const close of [...links]) close("页面已离开");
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

/** 处理渲染层的 openTransport：连接 daemon，建 MessageChannel，把一端交给页面。 */
export async function openTransport(contents: WebContents): Promise<TransportOpenResult> {
  let socket: Socket;
  try {
    socket = await connectDaemon();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (contents.isDestroyed()) {
    socket.destroy();
    return { ok: false, error: "窗口已关闭" };
  }
  const { port1, port2 } = new MessageChannelMain();
  const links = linksOf(contents);
  const close = pipeSocketToPort(socket, port1, () => links.delete(close));
  links.add(close);
  contents.postMessage(Channels.transportPort, null, [port2]);
  return { ok: true };
}

export function closeAllLinks(): void {
  for (const links of linksByContents.values()) {
    for (const close of [...links]) close("应用退出");
  }
}
