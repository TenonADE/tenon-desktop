import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  frameUrl: "",
  onNavigate: undefined as ((event: { isMainFrame: boolean; url: string; preventDefault: () => void }) => void) | undefined,
  png: Buffer.from([137, 80, 78, 71]),
}));

vi.mock("electron", () => ({
  BrowserWindow: class FakeWindow extends EventEmitter {
    private destroyed = false;
    webContents = {
      mainFrame: { get frames() { return state.frameUrl ? [{ url: state.frameUrl }] : []; } },
      setAudioMuted: () => {},
      setWindowOpenHandler: () => {},
      on: (event: string, listener: (e: { isMainFrame: boolean; url: string; preventDefault: () => void }) => void) => {
        if (event === "will-frame-navigate") state.onNavigate = listener;
      },
      loadURL: async () => {},
      isDestroyed: () => this.destroyed,
      capturePage: async () => ({ isEmpty: () => false, toPNG: () => state.png }),
    };
    isDestroyed() { return this.destroyed; }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
  },
}));

const { capturePreview, samePreviewDocument } = await import("./artifact-preview");
const url = "tenon-artifact://local/open-1/index.html";

afterEach(() => {
  state.frameUrl = "";
  state.onNavigate = undefined;
});

it("校验预览来源时忽略片段，拒绝跨页和不同查询参数", () => {
  expect(samePreviewDocument(url, url)).toBe(true);
  expect(samePreviewDocument(`${url}#home`, url)).toBe(true);
  expect(samePreviewDocument(`${url}#tab/1`, url)).toBe(true);
  expect(samePreviewDocument(`${url}?tab=1`, url)).toBe(false);
  expect(samePreviewDocument("tenon-artifact://local/open-1/other.html#home", url)).toBe(false);
  expect(samePreviewDocument(undefined, url)).toBe(false);
});

it("页面启动后设置片段仍能截图，跳转到其他地址则拒绝", async () => {
  state.frameUrl = `${url}#home`;
  expect(await capturePreview(url, 320, 180)).toEqual(state.png);
  const checkNav = (isMainFrame: boolean, target: string) => {
    let blocked = false;
    state.onNavigate?.({ isMainFrame, url: target, preventDefault: () => { blocked = true; } });
    return blocked;
  };
  expect(checkNav(false, `${url}#home`)).toBe(false);
  expect(checkNav(false, "tenon-artifact://local/open-1/other.html")).toBe(true);
  expect(checkNav(false, `${url}?x=1`)).toBe(true);
  expect(checkNav(true, url)).toBe(true);

  state.frameUrl = "tenon-artifact://local/open-1/other.html";
  expect(await capturePreview(url, 320, 180)).toBeNull();
  expect(await capturePreview(`${url}#home`, 320, 180)).toBeNull();
});
