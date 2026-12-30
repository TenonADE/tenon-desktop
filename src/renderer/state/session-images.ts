import type { ReadSessionImage, SessionImageData } from "@tenonade/protocol";
import { t } from "../i18n";
import { CHUNK, decodeBytes, imageType, MAX_FILE } from "../lib/attachments";
import { clientFor } from "./connections";

export type ImageTarget = Pick<ReadSessionImage, "path" | "replyId" | "itemId" | "contentIndex">;

export const imagePath = (value: string) => /\.(?:webp|png|jpe?g|gif)(?:[?#]|$)/i.test(value);

function check(data: SessionImageData, offset: number) {
  const bytes = decodeBytes(data.data);
  if (data.offset !== offset || !bytes.length || bytes.length > CHUNK || offset + bytes.length > data.size ||
      data.size > MAX_FILE || (!offset && imageType(bytes) !== data.mimeType)) throw new Error(t("file.invalidData"));
  return bytes;
}

export async function readThumbnail(hostId: string, sessionId: string, target: ImageTarget) {
  const data = await clientFor(hostId).request({ type: "ReadSessionImage", sessionId, ...target });
  const bytes = check(data, 0);
  if (bytes.length !== data.size) throw new Error(t("file.invalidData"));
  return { blob: new Blob([bytes], { type: data.mimeType }), version: data.version };
}

export async function readOriginal(hostId: string, sessionId: string, target: ImageTarget, previewVersion?: string) {
  // 文字链接没有预载缩略图，点开时再取版本。已显示的插图始终沿用原版本。
  const version = previewVersion ?? (await readThumbnail(hostId, sessionId, target)).version;
  const client = clientFor(hostId);
  const parts: BlobPart[] = [];
  let offset = 0, size: number | undefined, type: string | undefined;
  do {
    const data = await client.request({ type: "ReadSessionImage", sessionId, ...target, version, offset });
    if (data.version !== version || (size !== undefined && (data.size !== size || data.mimeType !== type))) {
      throw new Error(t("file.invalidData"));
    }
    const bytes = check(data, offset);
    size = data.size;
    type = data.mimeType;
    parts.push(bytes);
    offset += bytes.length;
  } while (offset < size);
  return new Blob(parts, { type });
}

export async function loadWebImage(url: string) {
  const data = await window.tenon!.loadExternalImage(url);
  const type = data && imageType(data);
  if (!data || !type || data.length > MAX_FILE) throw new Error(t("attach.readFailed"));
  return { blob: new Blob([new Uint8Array(data)], { type }) };
}
