import type { ImportArtifact } from "@tenonade/protocol";
import { t } from "../i18n";
import { readChunks } from "../lib/artifact-host";
import { checkPackageSizes, entryKind, packArtifact, type ArtifactPackage } from "../lib/artifact-package";
import { CHUNK, encodeBytes } from "../lib/attachments";
import { RequestError } from "../lib/client";
import { clientFor } from "./connections";
import type { TodoPlace } from "./workbench";

/** 只读用户当前选择的不可变版本。入口、种类不能取最新摘要，文件也不能取沙箱的响应。 */
export async function exportArtifact(hostId: string, artifactId: string, version: number) {
  const { signal } = new AbortController();
  const { artifact } = await clientFor(hostId).request({ type: "GetArtifact", artifactId, version });
  const current = artifact.versions.find(v => v.version === version);
  if (!current || !artifact.files || artifact.files.length !== current.fileCount ||
      artifact.files.reduce((sum, f) => sum + f.size, 0) !== current.totalBytes) throw new Error("Missing artifact files");
  checkPackageSizes(artifact.files.map(f => f.size));
  const files: ArtifactPackage["files"] = [];
  for (const { path, size } of artifact.files) {
    const { body } = await readChunks(hostId, { type: "ReadArtifactFile", source: "artifact", artifactId, artifactVersion: version, path }, signal);
    if (body.length !== size) throw new Error("Incomplete file");
    files.push({ path, bytes: body });
  }
  const { title, url } = artifact;
  const { entry } = current;
  const data = await packArtifact({ title, url, kind: entryKind(entry), entry, files });
  await window.tenon!.saveArtifact(title, data);
}

/** 每次确认固定一组 ID、目的地和提交参数。重试只从已确认的进度继续，换连接才从头上传。 */
export function prepareImport({ hostId, projectId }: TodoPlace, { entry, title, url, files }: ArtifactPackage) {
  const artifactId = crypto.randomUUID();
  const uploadId = crypto.randomUUID();
  const command: ImportArtifact = { type: "ImportArtifact", artifactId, uploadId, entry, title, url, projectId };
  let connection: object | undefined;
  let index = 0;
  let offset = 0;
  let submitted = false;

  return async () => {
    const client = clientFor(hostId);
    if (submitted) {
      try {
        return (await client.request(command)).artifact;
      } catch (error) {
        // 提交结果未知时先按原参数查回执。只有确认没有暂存批次才能重传。
        if (!(error instanceof RequestError && error.error.type === "CommandError" &&
          error.error.code === "InvalidArguments" && error.message === "Incomplete artifact upload or missing entry")) throw error;
        submitted = false;
        connection = undefined;
      }
    }
    if (client.connectionToken !== connection) {
      connection = client.connectionToken;
      index = offset = 0;
    }
    function checkConnection() {
      if (!connection || client.connectionToken !== connection) throw new Error(t("artifacts.interrupted"));
    }
    while (index < files.length) {
      checkConnection();
      const { path, bytes } = files[index]!;
      const part = bytes.subarray(offset, offset + CHUNK);
      await client.request({ type: "UploadArtifactFile", artifactId, uploadId, path,
        size: bytes.length, offset, data: encodeBytes(part) });
      offset += part.length;
      if (offset === bytes.length) {
        index++;
        offset = 0;
      }
    }
    checkConnection();
    submitted = true;
    return (await client.request(command)).artifact;
  };
}
