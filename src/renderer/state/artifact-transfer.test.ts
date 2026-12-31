import type { Command } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { CHUNK } from "../lib/attachments";
import { parsePackage, type ArtifactPackage } from "../lib/artifact-package";
import { ProtocolClient, RequestError } from "../lib/client";
import { MockDaemon } from "../lib/mock/mock-daemon";
import { connections, type Connection } from "./connections";
import { exportArtifact, prepareImport } from "./artifact-transfer";

const place = { hostId: "h", projectId: "p" };
const data: ArtifactPackage = { kind: "html", title: "示例", entry: "index.html", files: [
  { path: "index.html", bytes: new TextEncoder().encode("<h1>原文</h1>") },
  { path: "test/empty", bytes: new Uint8Array(0) },
] };

afterEach(() => {
  connections.delete(place.hostId);
  vi.unstubAllGlobals();
});

it("同一批串行传输，连接变化从头发，提交结果未知先重发原命令", async () => {
  const calls: Command[] = [];
  let commits = 0;
  const client = {
    connectionToken: {},
    async request(command: Command) {
      calls.push(command);
      if (calls.length === 1) client.connectionToken = {};
      if (command.type === "ImportArtifact") {
        commits++;
        if (commits === 1) throw new Error("closed");
        if (commits === 2) throw new RequestError({ type: "CommandError", code: "InvalidArguments", message: "Incomplete artifact upload or missing entry" });
        return { artifact: { id: command.artifactId } };
      }
      return { type: "Ok" };
    },
  };
  connections.set("h", { client } as unknown as Connection);
  const run = prepareImport(place, { ...data, files: [{ path: data.entry, bytes: new Uint8Array(CHUNK + 1) }, data.files[1]!] });
  await expect(run()).rejects.toThrow(/导入中断|interrupted/);
  expect(calls).toHaveLength(1);
  await expect(run()).rejects.toThrow("closed");
  await run();
  const uploads = calls.filter(c => c.type === "UploadArtifactFile");
  expect(uploads.map(c => [c.offset, atob(c.data).length])).toEqual([[0, CHUNK], [0, CHUNK], [CHUNK, 1], [0, 0], [0, CHUNK], [CHUNK, 1], [0, 0]]);
  expect(calls[4]).toEqual(calls[5]);
  expect(calls[4]).toEqual(calls.at(-1));
  expect(new Set(uploads.map(c => c.artifactId))).toHaveLength(1);
  expect(new Set(uploads.map(c => c.uploadId))).toHaveLength(1);
});

it("mock 只允许已启用的工作台导入，同一批只建一份，导出指定版本原始文件，读取失败不写文件", async () => {
  const daemon = new MockDaemon({ features: { unifiedWorkbench: true, artifactFiles: true } });
  const client = new ProtocolClient({ open: daemon.open });
  connections.set("h", { client } as Connection);
  client.start();
  try {
    await vi.waitUntil(() => !!client.connectionToken);
    const run = prepareImport(place, data);
    await expect(run()).rejects.toMatchObject({ error: { code: "Forbidden" } });
    daemon.setPlugin("workbench", { type: "PluginInfo", enabled: true, status: "running",
      manifest: { id: "workbench", name: "Workbench", api: 1, entry: "index.js", version: "0.1.0", contributes: {} } });
    const item = await run();
    expect(await run()).toEqual(item);
    expect(daemon.artifacts.size).toBe(1);
    expect(item.projectId).toBe("p");
    await expect(client.request({ type: "ImportArtifact", artifactId: item.id, uploadId: "other", title: "另一个", entry: data.entry }))
      .rejects.toMatchObject({ error: { code: "ArtifactExists" } });
    daemon.publishNote(item.id, { markdown: "第二版", title: item.title });
    const saveArtifact = vi.fn<(title: string, bytes: Uint8Array<ArrayBuffer>) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("window", { tenon: { saveArtifact } });
    await exportArtifact("h", item.id, 1);
    expect(await parsePackage(new File([saveArtifact.mock.calls[0]![1]], "first.tenon"))).toEqual(data);
    daemon.artifactFiles.delete(item.id + "/1/index.html");
    await expect(exportArtifact("h", item.id, 1)).rejects.toThrow("Missing artifact files");
    expect(saveArtifact).toHaveBeenCalledTimes(1);
  } finally {
    client.stop();
  }
});
