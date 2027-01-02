import type { ArtifactFileData, ReadArtifactFile } from "@tenonade/protocol";
import type { DesktopBridge } from "../../shared/bridge";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connections, type Connection } from "../state/connections";
import { mountArtifact, unmountArtifact } from "./artifact-host";
import { clearPreviewImages, previewImage } from "./preview-image";

const source = { source: "artifact", hostId: "test", artifactId: "page", artifactVersion: 1, entryPath: "index.html", css: "light" } as const;
const request = vi.fn<(command: ReadArtifactFile, id: string | undefined, signal: AbortSignal) => Promise<ArtifactFileData>>(async () => ({
  type: "ArtifactFileData", version: "v1", mimeType: "text/html", data: btoa("ok"), offset: 0, size: 2,
}));
const capturePreview = vi.fn<DesktopBridge["capturePreview"]>(async () => new Uint8Array([1]));
const cancelPreview = vi.fn<DesktopBridge["cancelPreview"]>();
const load = (signal = new AbortController().signal) => previewImage(source, 540, 300, signal);

beforeEach(() => {
  connections.set("test", { client: { request } } as unknown as Connection);
  vi.stubGlobal("window", { tenon: { capturePreview, cancelPreview } });
});
afterEach(() => {
  clearPreviewImages();
  connections.delete("test");
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("相同预览只制图一次，不持有原文件，主题、尺寸、页面和版本各自缓存", async () => {
  const [first, second] = await Promise.all([load(), load()]);
  expect(first?.type).toBe("image/png");
  expect(second).toBe(first);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]![2].aborted).toBe(true);
  const signal = new AbortController().signal;
  for (const change of [{ css: "dark" }, { entryPath: "other.html" }, { artifactVersion: 2 }]) {
    expect(await previewImage({ ...source, ...change }, 540, 300, signal)).not.toBe(first);
  }
  expect(await previewImage(source, 540, 400, signal)).not.toBe(first);
  expect(await load()).toBe(first);
  expect(capturePreview).toHaveBeenCalledTimes(5);
  clearPreviewImages();
  expect(await load()).not.toBe(first);
});

it("遮挡时中止当前制图，跳过已移走的排队页面，取消和失败都不缓存", async () => {
  const running = new AbortController(), queued = new AbortController();
  const started = Promise.withResolvers<void>();
  const held = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  capturePreview.mockImplementationOnce(() => { started.resolve(); return held.promise; }).mockResolvedValueOnce(null);
  const first = load(running.signal);
  const second = load(queued.signal);
  await started.promise;
  expect(capturePreview).toHaveBeenCalledTimes(1);
  queued.abort();
  running.abort();
  expect(cancelPreview).toHaveBeenCalledExactlyOnceWith(capturePreview.mock.calls[0]![0]);
  expect(await Promise.all([first, second])).toEqual([null, null]);
  held.resolve(new Uint8Array([1]));
  expect(await load()).toBeNull();
  expect(await load()).toBeInstanceOf(Blob);
  expect(capturePreview).toHaveBeenCalledTimes(3);
});

it("取消等待中的共享文件读取后，别的页面可以制图，交互视图仍能继续读", async () => {
  const { openId } = mountArtifact(source);
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const file = Promise.withResolvers<ArtifactFileData>();
  request.mockImplementationOnce(() => { started.resolve(); return file.promise; });
  try {
    const pending = load(controller.signal);
    await started.promise;
    controller.abort();
    expect(await pending).toBeNull();
    expect(request.mock.calls[0]![2].aborted).toBe(false);
    const other = await previewImage({ ...source, entryPath: "other.html" }, 540, 300, new AbortController().signal);
    expect(other).toBeInstanceOf(Blob);
    expect(capturePreview).toHaveBeenCalledTimes(1);
  } finally {
    unmountArtifact(openId);
    file.resolve({ type: "ArtifactFileData", version: "v1", mimeType: "text/html", data: btoa("ok"), offset: 0, size: 2 });
  }
});

it("超过图片字节上限后淘汰旧预览", async () => {
  capturePreview.mockResolvedValueOnce(new Uint8Array(5 * 1024 * 1024)).mockResolvedValueOnce(new Uint8Array(5 * 1024 * 1024));
  const first = await load();
  await previewImage(source, 540, 400, new AbortController().signal);
  expect(await load()).not.toBe(first);
  expect(capturePreview).toHaveBeenCalledTimes(3);
});
