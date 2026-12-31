import type { ArtifactKind, ArtifactSummary } from "@tenonade/protocol";
import { validArtifactPath, webLink } from "./artifact-host";
import { encodeBytes, MAX_FILE } from "./attachments";

// 64 MiB 原文编码成 base64，另留文件名、JSON 转义和元数据的空间。
const MAX_JSON = 96 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const MAX_COUNT = 256;

export class PackageError extends Error {
  constructor(readonly reason: "invalid" | "limit" | "version" | "note" = "invalid") {
    super(reason);
  }
}

export type ArtifactPackage = Pick<ArtifactSummary, "title" | "kind" | "entry" | "url"> & {
  files: { path: string; bytes: Uint8Array }[];
};

export function checkPackageSizes(sizes: number[]) {
  if (sizes.length > MAX_COUNT || sizes.some(size => size > MAX_FILE) ||
      sizes.reduce((total, size) => total + size, 0) > MAX_TOTAL) throw new PackageError("limit");
}

export function entryKind(entry: string): ArtifactKind {
  if (entry === "note.md") return "note";
  if (entry === "canvas.json") return "canvas";
  if (/\.html?$/i.test(entry)) return "html";
  throw new PackageError();
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k));
}

function unpack(value: unknown): ArtifactPackage {
  if (!fields(value, ["format", "version", "title", "kind", "entry", "url", "files"]) ||
    value.format !== "tenon-artifact") throw new PackageError();
  if (value.version !== 1) throw new PackageError("version");
  const { title, kind, entry, url, files } = value;
  if (typeof title !== "string" || !title.trim() || title.length > 400 || /\p{Cs}/u.test(title) || Array.from(title).length > 200 ||
    typeof entry !== "string" || !Array.isArray(files) || !files.length) throw new PackageError();
  if (url !== undefined) {
    if (typeof url !== "string" || url.length > 4096 || !webLink(url)) throw new PackageError();
    const parsed = new URL(url);
    if (parsed.username || parsed.password) throw new PackageError();
  }
  const expected = entryKind(entry);
  if (kind !== expected) throw new PackageError();
  if (files.length > MAX_COUNT) throw new PackageError("limit");
  if (kind === "note" && files.length !== 1) throw new PackageError("note");
  const paths = new Set<string>();
  const encoded = files.map(file => {
    if (!fields(file, ["path", "data"])) throw new PackageError();
    const { path, data } = file;
    if (typeof path !== "string" || path.length > 4096 || !validArtifactPath(path) || /\p{Cs}/u.test(path) ||
      paths.has(path) || typeof data !== "string") throw new PackageError();
    paths.add(path);
    if (data.length % 4) throw new PackageError();
    const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    return { path, data, size: data.length / 4 * 3 - padding };
  });
  // 所有文件先按标准 base64 的长度检查总量，再分配原始字节。
  if (!paths.has(entry)) throw new PackageError();
  checkPackageSizes(encoded.map(f => f.size));
  const contents = encoded.map(({ path, data }) => {
    const binary = atob(data);
    if (btoa(binary) !== data) throw new PackageError();
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return { path, bytes };
  });
  if (kind === "note") {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(contents[0]!.bytes);
    if (!text.trim() || text.length > 262144 || Array.from(text).length > 131072) throw new PackageError("note");
  }
  return { title, kind: expected, entry, url, files: contents };
}

export async function parsePackage(file: File): Promise<ArtifactPackage> {
  if (!/\.tenon$/i.test(file.name)) throw new PackageError();
  if (file.size > MAX_JSON) throw new PackageError("limit");
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parts: string[] = [];
    let size = 0;
    const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
    await stream.pipeTo(new WritableStream({
      write(chunk) {
        size += chunk.byteLength;
        if (size > MAX_JSON) throw new PackageError("limit");
        parts.push(decoder.decode(chunk, { stream: true }));
      },
    }));
    parts.push(decoder.decode());
    const json = parts.join("");
    parts.length = 0;
    // base64 不含这些分隔符。阻止极深嵌套或海量小元素在 JSON.parse 时占满内存。
    const delimiters = /[{},[]/g;
    for (let i = 0; delimiters.test(json); i++) {
      if (i > (MAX_COUNT + 3) * 4120) throw new PackageError("limit");
    }
    return unpack(JSON.parse(json));
  } catch (error) {
    throw error instanceof PackageError ? error : new PackageError();
  }
}

export async function packArtifact({ title, kind, entry, url, files }: ArtifactPackage) {
  const json = JSON.stringify({ format: "tenon-artifact", version: 1, title, kind, entry, url,
    files: files.map(({ path, bytes }) => ({ path, data: encodeBytes(bytes) })),
  });
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
