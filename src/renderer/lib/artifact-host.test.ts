import type { ArtifactFileData, ReadArtifactFile } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { connections, type Connection } from "../state/connections";
import { loadArtifactFile, readArtifactEntry, mountArtifact, setArtifactActive, unmountArtifact } from "./artifact-host";
import { CHUNK } from "./attachments";
import { RequestError } from "./client";

const request = vi.fn<(command: ReadArtifactFile, id?: string, signal?: AbortSignal) => Promise<ArtifactFileData>>();
const entryPath = "web/页面 #1.html";
const ids: string[] = [];
function mount() {
  connections.set("remote", { client: { request } } as unknown as Connection);
  const result = mountArtifact({ hostId: "remote", sessionId: "s", projectId: "p", entryPath });
  ids.push(result.openId);
  return result;
}
const chunk = (text: string, size = text.length, offset = 0, version = "v1"): ArtifactFileData => ({
  type: "ArtifactFileData", version, mimeType: "text/html", data: btoa(text), offset, size,
});
const changed = new RequestError({ type: "CommandError", code: "FileChanged", message: "changed" });

afterEach(() => {
  ids.splice(0).forEach(unmountArtifact);
  connections.delete("remote");
  request.mockReset();
});

it("按实际字节数拼接，首段不发 offset；并发和后续请求共用一份结果", async () => {
  const { openId, url } = mount();
  expect(url).toBe(`tenon-artifact://local/${openId}/web/%E9%A1%B5%E9%9D%A2%20%231.html`);
  request.mockResolvedValueOnce(chunk("A".repeat(CHUNK), CHUNK + 1)).mockResolvedValueOnce(chunk("ÿ", CHUNK + 1, CHUNK));
  const load = () => loadArtifactFile(openId, entryPath);
  const [file, other] = await Promise.all([load(), load()]);
  expect(file).toBe(other);
  expect(await load()).toBe(file);
  expect(file?.mimeType).toBe("text/html");
  expect(file?.body.length).toBe(CHUNK + 1);
  expect(file?.body.slice(-2)).toEqual(new Uint8Array([65, 255]));
  const command = { type: "ReadArtifactFile", source: "file", sessionId: "s", projectId: "p", path: entryPath };
  expect(request.mock.calls.map(([input]) => input)).toStrictEqual([command, { ...command, offset: CHUNK, version: "v1" }]);
});

it("FileChanged 丢弃旧内容重读，连续变化只重试一次，失败不占缓存", async () => {
  const { openId } = mount();
  request.mockResolvedValueOnce(chunk("a", 2)).mockRejectedValueOnce(changed).mockResolvedValueOnce(chunk("b", 1, 0, "v2"));
  expect((await loadArtifactFile(openId, "a"))?.body).toEqual(new Uint8Array([98]));
  expect(request.mock.calls[2]![0]).not.toHaveProperty("version");
  request.mockRejectedValueOnce(changed).mockRejectedValueOnce(changed).mockResolvedValueOnce(chunk(""));
  expect(await loadArtifactFile(openId, "b")).toBeNull();
  expect(request).toHaveBeenCalledTimes(5);
  expect((await loadArtifactFile(openId, "b"))?.body).toHaveLength(0);
});

it("刷新隔离缓存，卸载时终止读取，旧 ID 和越界路径不读文件", async () => {
  const { openId } = mount();
  for (const path of ["/x", "../x", "a/../x", "a\\b", "D:/a", ""]) expect(await loadArtifactFile(openId, path)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(chunk("a", 2)).mockResolvedValueOnce(chunk("b"));
  const pending = loadArtifactFile(openId, entryPath);
  unmountArtifact(openId);
  expect(request.mock.calls[0]![2]?.aborted).toBe(true);
  expect(await pending).toBeNull();
  expect(await loadArtifactFile(openId, entryPath)).toBeNull();
  expect((await loadArtifactFile(mount().openId, entryPath))?.body).toEqual(new Uint8Array([98]));
  expect(request).toHaveBeenCalledTimes(2);
});

it("分片版本或位置不符时不返回拼错的文件", async () => {
  const { openId } = mount();
  for (const second of [chunk("b", 2, 1, "v2"), chunk("b", 2, 0)]) {
    request.mockResolvedValueOnce(chunk("a", 2)).mockResolvedValueOnce(second);
    expect(await loadArtifactFile(openId, entryPath)).toBeNull();
  }
});

it("快照读取携带产物版本，文件指纹只用于续读，同版本跨挂载共用缓存", async () => {
  connections.set("remote", { client: { request } } as unknown as Connection);
  const snapshot = (artifactVersion: number) => {
    const { openId } = mountArtifact({ hostId: "remote", source: "artifact", artifactId: "a", artifactVersion, entryPath });
    ids.push(openId);
    return openId;
  };
  const a = snapshot(2);
  const b = snapshot(2);
  request.mockResolvedValueOnce(chunk("a", 2)).mockResolvedValueOnce(chunk("b", 2, 1)).mockResolvedValueOnce(chunk("c"));
  const pending = loadArtifactFile(a, entryPath);
  unmountArtifact(a);
  expect(request.mock.calls[0]![2]?.aborted).toBe(false);
  const result = await loadArtifactFile(b, entryPath);
  expect(result).toBe(await pending);
  expect(result?.body).toEqual(new Uint8Array([97, 98]));
  expect((await loadArtifactFile(snapshot(3), entryPath))?.body).toEqual(new Uint8Array([99]));
  const command = { type: "ReadArtifactFile", source: "artifact", artifactId: "a", artifactVersion: 2, path: entryPath };
  expect(request.mock.calls.map(([input]) => input)).toStrictEqual([command, { ...command, offset: 1, version: "v1" }, { ...command, artifactVersion: 3 }]);
  unmountArtifact(b);
  expect(request.mock.calls[0]![2]?.aborted).toBe(true);
});

it("只为已发布的 HTML 插入低优先级主题，保留文档模式、页面样式与原始缓存", async () => {
  const file = mount();
  const page = mountArtifact({ source: "artifact", hostId: "remote", artifactId: "a", artifactVersion: 1, entryPath,
    css: "@layer tenon {body{color:red}}" });
  ids.push(page.openId);
  const html = '<!DOCTYPE html><html lang="en"><head><style>body{color:blue}</style></head>';
  request.mockResolvedValueOnce({ ...chunk(html), mimeType: "text/html; charset=utf-8" })
    .mockResolvedValueOnce(chunk(html)).mockResolvedValueOnce({ ...chunk(html), mimeType: "text/plain" });
  const text = (asset: { body: Uint8Array } | null) => new TextDecoder().decode(asset?.body);
  expect(text(await loadArtifactFile(page.openId, entryPath))).toBe(html.replace("<head>", "<head><style>@layer tenon {body{color:red}}</style>"));
  expect(text(await readArtifactEntry(page.openId, entryPath))).toBe(html);
  expect(text(await loadArtifactFile(file.openId, entryPath))).toBe(html);
  expect(text(await loadArtifactFile(page.openId, "other.txt"))).toBe(html);
});

it("隐藏画布后停止取文件，最后一个预览释放才取消共享读取，恢复后重新加载", async () => {
  connections.set("remote", { client: { request } } as unknown as Connection);
  const source = { source: "artifact", hostId: "remote", artifactId: "canvas", artifactVersion: 1, entryPath: "canvas.json" } as const;
  const a = mountArtifact(source).openId, b = mountArtifact(source).openId;
  ids.push(a, b);
  request.mockResolvedValue(chunk("page"));
  const file = await loadArtifactFile(a, "page.html");
  const signal = request.mock.calls[0]![2]!;
  setArtifactActive(a, false);
  expect(await loadArtifactFile(a, "page.html")).toBeNull();
  expect(await loadArtifactFile(b, "page.html")).toBe(file);
  expect(signal.aborted).toBe(false);
  setArtifactActive(b, false);
  expect(signal.aborted).toBe(true);
  setArtifactActive(a, true);
  const pending = loadArtifactFile(a, "page.html");
  setArtifactActive(a, false);
  setArtifactActive(a, true);
  const restored = loadArtifactFile(a, "page.html");
  expect(await pending).toBeNull();
  expect(await restored).toEqual(file);
  // 旧请求的取消回调不能清掉恢复后同路径的新缓存。
  expect(await loadArtifactFile(a, "page.html")).toBe(await restored);
  expect(request).toHaveBeenCalledTimes(3);
});
