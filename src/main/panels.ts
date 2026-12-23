// 面板网页的加载和隔离。插件自带的网页不能联网，只能读自己的文件，其余都经桌面端转交。
import { extname } from "node:path";
import { app, ipcMain, protocol, session, type WebContents } from "electron";
import { Channels, PANEL_SCHEME } from "../shared/bridge";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm",
};

/** 'self' 是这个面板自己的地址。脚本只能来自插件文件，不能写在页面里。 */
const CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' data: blob:", "connect-src 'self'", "worker-src blob:",
  "form-action 'none'", "base-uri 'none'",
].join("; ");

/** 须在 app ready 之前调用。 */
export function registerPanelScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: PANEL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
}

/** CSP 管不到 WebRTC。禁止直连 UDP，TCP 一律走不存在的代理。daemon 连接由主进程的 Node 建立，不受影响。 */
export async function blockPanelNetwork(devUrl: string | undefined): Promise<void> {
  app.on("web-contents-created", (_event, contents) => contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"));
  await session.defaultSession.setProxy({
    proxyRules: "http://127.0.0.1:9", proxyBypassRules: ["<-loopback>", ...(devUrl ? [new URL(devUrl).host] : [])].join(";"),
  });
}

export function servePanels(contents: () => WebContents | undefined): void {
  const pending = new Map<number, { target: WebContents; resolve(data: Uint8Array<ArrayBuffer> | null): void }>();
  let next = 0;
  // 窗口刷新、崩溃或关闭后，之前的请求不会再有回应。
  app.on("web-contents-created", (_event, created) => {
    const clear = () => {
      for (const [id, { target, resolve }] of pending) {
        if (target !== created) continue;
        pending.delete(id);
        resolve(null);
      }
    };
    created.on("did-navigate", clear);
    created.on("render-process-gone", clear);
    created.on("destroyed", clear);
  });
  ipcMain.on(Channels.panelAsset, (event, requestId: number, data: Uint8Array<ArrayBuffer> | null) => {
    if (event.sender !== contents() || event.senderFrame !== event.sender.mainFrame) return;
    pending.get(requestId)?.resolve(data);
    pending.delete(requestId);
  });
  protocol.handle(PANEL_SCHEME, async ({ url, method }) => {
    const target = contents();
    if (!target || method !== "GET") return new Response(null, { status: 405 });
    const { host, pathname } = new URL(url);
    const path = decodeURIComponent(pathname.slice(1));
    const data = await new Promise<Uint8Array<ArrayBuffer> | null>((resolve) => {
      pending.set(++next, { target, resolve });
      target.send(Channels.panelAsset, next, host, path);
    });
    return new Response(data, {
      status: data ? 200 : 404,
      headers: {
        "Content-Type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
        "Content-Security-Policy": CSP,
        // 沙箱里的页面没有来源，模块脚本和字体都按跨域请求。
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
        "X-DNS-Prefetch-Control": "off",
      },
    });
  });
}
