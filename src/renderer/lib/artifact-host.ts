// 挂载只在本次打开期间有效。刷新和关闭会终止分片读取，并释放整个缓存。
import type { ReadArtifactFile } from "@tenonade/protocol";
import { ARTIFACT_SCHEME, type ArtifactAsset } from "../../shared/bridge";
import { clientFor } from "../state/connections";
import { decodeBytes } from "./attachments";
import { RequestError } from "./client";

interface Artifact extends Pick<ReadArtifactFile, "sessionId" | "projectId"> {
  hostId: string;
  entryPath: string;
}

interface Mount extends Artifact {
  files: Map<string, Promise<ArtifactAsset | null>>;
  controller: AbortController;
}

const mounts = new Map<string, Mount>();

export function mountArtifact(artifact: Artifact) {
  const openId = crypto.randomUUID();
  mounts.set(openId, { ...artifact, files: new Map(), controller: new AbortController() });
  const path = artifact.entryPath.split("/").map(encodeURIComponent).join("/");
  return { openId, url: `${ARTIFACT_SCHEME}://local/${openId}/${path}` };
}

export function unmountArtifact(openId: string): void {
  mounts.get(openId)?.controller.abort();
  mounts.delete(openId);
}

async function readFile({ hostId, sessionId, projectId, controller: { signal } }: Mount, path: string): Promise<ArtifactAsset> {
  const client = clientFor(hostId);
  const command: ReadArtifactFile = { type: "ReadArtifactFile", source: "file", sessionId, projectId, path };
  // 首段不带 offset。后续每段最多 512 KiB，按实际收到的字节数推进。
  const first = await client.request(command, undefined, signal);
  const { version, size, mimeType } = first;
  const body = new Uint8Array(size);
  let offset = 0;
  let part = first;
  for (;;) {
    signal.throwIfAborted();
    if (part.offset !== offset || part.size !== size || part.version !== version) throw new Error("Inconsistent artifact chunk");
    const bytes = decodeBytes(part.data);
    if (!bytes.length && offset < size) throw new Error("Incomplete artifact file");
    body.set(bytes, offset);
    offset += bytes.length;
    if (offset === size) return { body, mimeType };
    part = await client.request({ ...command, version, offset }, undefined, signal);
  }
}

export function validArtifactPath(path: string): boolean {
  return typeof path === "string" && !/[\\\0]|^[a-z]:/i.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== "..");
}

export async function loadArtifactFile(openId: string, path: string): Promise<ArtifactAsset | null> {
  const mount = mounts.get(openId);
  if (!mount || !validArtifactPath(path)) return null;
  const cached = mount.files.get(path);
  if (cached) return cached;
  const pending = readFile(mount, path).catch(error => {
    if (!mount.controller.signal.aborted && error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "FileChanged") {
      return readFile(mount, path);
    }
    throw error;
  }).catch(() => {
    mount.files.delete(path);
    return null;
  });
  mount.files.set(path, pending);
  return pending;
}
