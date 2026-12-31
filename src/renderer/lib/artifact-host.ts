// 每次打开都使用独立的 ID。实时文件只在本次挂载中缓存。
import type { ReadArtifactFile } from "@tenonade/protocol";
import { ARTIFACT_SCHEME, type ArtifactAsset } from "../../shared/bridge";
import { clientFor } from "../state/connections";
import { themedHtml } from "./artifact-theme";
import { decodeBytes } from "./attachments";
import { RequestError } from "./client";

export type Artifact = { hostId: string; entryPath: string } & (
  | { source?: "file"; sessionId: string; projectId?: string }
  | { source: "artifact"; artifactId: string; artifactVersion: number; css?: string }
);

interface Cache {
  files: Map<string, Promise<ArtifactAsset | null>>;
  controller: AbortController;
  users: number;
}

type Mount = Artifact & { cache: Cache; key?: string };

// 同台电脑的同一不可变版本在缩略图和右栏间共享。最后一个视图关闭时释放。
const snapshots = new Map<string, Cache>();
const mounts = new Map<string, Mount>();

export function mountArtifact(artifact: Artifact) {
  const openId = crypto.randomUUID();
  const key = artifact.source === "artifact" ? JSON.stringify([artifact.hostId, artifact.artifactId, artifact.artifactVersion]) : undefined;
  const cache = (key && snapshots.get(key)) || { files: new Map(), controller: new AbortController(), users: 0 };
  cache.users++;
  if (key) snapshots.set(key, cache);
  mounts.set(openId, { ...artifact, key, cache });
  return { openId, url: artifactUrl(openId, artifact.entryPath) };
}

export function artifactUrl(openId: string, entryPath: string) {
  const path = entryPath.split("/").map(encodeURIComponent).join("/");
  return `${ARTIFACT_SCHEME}://local/${openId}/${path}`;
}

export function unmountArtifact(openId: string): void {
  const mount = mounts.get(openId);
  if (mount && --mount.cache.users === 0) {
    mount.cache.controller.abort();
    if (mount.key) snapshots.delete(mount.key);
  }
  mounts.delete(openId);
}

export async function readChunks(hostId: string, command: ReadArtifactFile, signal: AbortSignal) {
  try {
    return await readFile(hostId, command, signal);
  } catch (error) {
    if (!signal.aborted && error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "FileChanged") {
      return readFile(hostId, command, signal);
    }
    throw error;
  }
}

async function readFile(hostId: string, command: ReadArtifactFile, signal: AbortSignal): Promise<ArtifactAsset> {
  const client = clientFor(hostId);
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

/** 首次打开时保留错误原因，供卡片和面板提示。 */
export async function readArtifactEntry(openId: string, path: string): Promise<ArtifactAsset | null> {
  const mount = mounts.get(openId);
  if (!mount || !validArtifactPath(path)) return null;
  const cached = mount.cache.files.get(path);
  if (cached) return cached;
  const command: ReadArtifactFile = mount.source === "artifact"
    ? { type: "ReadArtifactFile", source: "artifact", artifactId: mount.artifactId, artifactVersion: mount.artifactVersion, path }
    : { type: "ReadArtifactFile", source: "file", sessionId: mount.sessionId, projectId: mount.projectId, path };
  const pending = readChunks(mount.hostId, command, mount.cache.controller.signal).catch(error => {
    mount.cache.files.delete(path);
    throw error;
  });
  mount.cache.files.set(path, pending);
  return pending;
}

/** 沙箱内请求对所有失败统一返回 404。 */
export async function loadArtifactFile(openId: string, path: string) {
  const mount = mounts.get(openId);
  const file = await readArtifactEntry(openId, path).catch(() => null);
  if (mount?.source === "artifact" && mount.css && file && /^text\/html\s*(;|$)/i.test(file.mimeType)) {
    return { ...file, body: themedHtml(file.body, mount.css) };
  }
  return file;
}

export const webLink = (value: string) => /^https?:\/\/[^\s/]+[^\s]*$/i.test(value) && URL.canParse(value);
