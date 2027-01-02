// 只绘制已挂载的离线产物。独立的离屏窗口没有 preload，不能截到聊天内容或别的窗口。
import { BrowserWindow } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { ARTIFACT_SCHEME } from "../shared/bridge";

let current: { url: string; window: BrowserWindow } | undefined;

export function cancelPreview(url?: string) {
  if (!current || (url !== undefined && current.url !== url)) return;
  const { window } = current;
  current = undefined;
  if (!window.isDestroyed()) window.destroy();
}

export function samePreviewDocument(candidate: string | undefined, expected: string) {
  if (!candidate) return false;
  const hash = candidate.indexOf("#");
  return (hash === -1 ? candidate : candidate.slice(0, hash)) === expected;
}

export async function capturePreview(url: string, width: number, height: number) {
  if (typeof url !== "string" || !url.startsWith(ARTIFACT_SCHEME + "://local/") || /["<>&\\\s#]/.test(url) ||
      ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096)) return null;
  // 保留原网页的布局尺寸，限制离屏表面和 PNG 的长边。
  const scale = Math.min(1, 1024 / Math.max(width, height));
  cancelPreview();
  const window = new BrowserWindow({
    width: Math.ceil(width * scale), height: Math.ceil(height * scale), show: false, frame: false, focusable: false, skipTaskbar: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true },
  });
  current = { url, window };
  const contents = window.webContents;
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", event => {
    if (event.isMainFrame || !samePreviewDocument(event.url, url)) event.preventDefault();
  });
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${ARTIFACT_SCHEME}:">
    <body style="margin:0;overflow:hidden"><iframe inert sandbox="allow-scripts" referrerpolicy="no-referrer" src="${url}"
    style="border:0;width:${width}px;height:${height}px;transform-origin:0 0;transform:scale(${scale})"></iframe>`;
  const closed = new Promise<null>(resolve => window.once("closed", () => resolve(null)));
  const timer = setTimeout(() => cancelPreview(url), 8000);
  async function paint() {
    await contents.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    // load 后给首帧脚本和合成器留出绘制时间，动画只取这一帧。
    await delay(80);
    if (contents.isDestroyed() || !samePreviewDocument(contents.mainFrame.frames[0]?.url, url)) return null;
    const image = await contents.capturePage();
    return image.isEmpty() ? null : image.toPNG();
  }
  try {
    return await Promise.race([paint(), closed]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    cancelPreview(url);
  }
}
