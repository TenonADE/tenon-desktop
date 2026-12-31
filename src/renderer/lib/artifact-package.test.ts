import { expect, it } from "vitest";
import { checkPackageSizes, packArtifact, parsePackage, PackageError, type ArtifactPackage } from "./artifact-package";

const entry = "index.html";
const sample = { format: "tenon-artifact", version: 1, title: "示例", entry, kind: "html", files: [{ path: entry, data: "YQ==" }] };
async function gzip(blob: Blob) {
  const data = await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  return new File([data], "test.tenon");
}

for (const [kind, path] of [["html", "web/index.htm"], ["note", "note.md"], ["canvas", "canvas.json"]] as const) {
  it("导出再导入保留所有字节且不带来源对话或项目 " + kind, async () => {
    const files: ArtifactPackage["files"] = [{ path, bytes: new TextEncoder().encode("\uFEFF测试\n") }];
    if (kind !== "note") files.push({ path: "images/图.png", bytes: new Uint8Array([0, 255, 254]) }, { path: "empty", bytes: new Uint8Array() });
    const original = { kind, entry: path, title: "演示", url: "https://example.com/", files };
    const source = { ...original, projectId: "p", sessions: [{ id: "private" }], id: "old" };
    const bytes = await packArtifact(source);
    expect(await parsePackage(new File([bytes], "示例.tenon"))).toEqual(original);
  });
}

it("拒绝普通网页、损坏的压缩包、错误字段、越界或重复路径和无效入口", async () => {
  await expect(parsePackage(new File(["<html>"], "index.html"))).rejects.toBeInstanceOf(PackageError);
  await expect(parsePackage(new File(["<html>"], "bad.tenon"))).rejects.toBeInstanceOf(PackageError);
  const note = { kind: "note", entry: "note.md", files: [{ path: "note.md", data: "/w==" }] };
  const invalid = [
    { format: "other" }, { version: 2 }, { title: " " }, { title: "字".repeat(201) }, { title: 4 }, { url: "file:///tmp" },
    { url: "https://a:b@example.com/" }, { kind: "canvas" }, { entry: "missing.html" }, { id: "overwrite" },
    { files: [] }, { files: [...sample.files, ...sample.files] }, { files: [{ path: entry, data: "AA" }] }, note,
    { ...note, files: [{ path: "note.md", data: "YQ==" }, ...sample.files] },
    ...["../a", "a/./b", "/a", "C:a", "a\\b", "a//b", "a\0b"].map(path => ({ files: [...sample.files, { path, data: "" }] })),
  ];
  for (const patch of invalid) {
    const file = await gzip(new Blob([JSON.stringify({ ...sample, ...patch })]));
    await expect(parsePackage(file)).rejects.toBeInstanceOf(PackageError);
  }
});

it("原始文件总量上限含 64 MiB，额外一个字节就拒绝", () => {
  const mib = 1024 * 1024;
  const files = [20 * mib, 20 * mib, 20 * mib, 4 * mib];
  checkPackageSizes(files);
  expect(() => checkPackageSizes([...files, 1])).toThrow("limit");
});

it("限制文件数、单文件大小和 gzip 展开量", async () => {
  for (const files of [
    Array.from({ length: 257 }, (_, i) => ({ path: String(i), data: "" })),
    [{ path: entry, data: "A".repeat(28 * 1024 * 1024) }],
  ]) {
    const file = await gzip(new Blob([JSON.stringify({ ...sample, files })]));
    await expect(parsePackage(file)).rejects.toMatchObject({ reason: "limit" });
  }
  const block = new Blob([new Uint8Array(1024 * 1024)]);
  const bomb = await gzip(new Blob(Array(97).fill(block)));
  expect(bomb.size).toBeLessThan(128 * 1024);
  await expect(parsePackage(bomb)).rejects.toMatchObject({ reason: "limit" });
});
