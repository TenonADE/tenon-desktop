// 分段大小按原字节计算，base64 后仍能放进一帧。
export const CHUNK = 512 * 1024;
export const MAX_FILE = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
const MAX_IMAGE = 3.75 * 1024 * 1024;

export function encodeBytes(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

export function decodeBytes(data: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

export function imageType(head: Uint8Array): string | undefined {
  const prefix = String.fromCharCode(...head.subarray(0, 12));
  if (/^GIF8[79]a/.test(prefix)) return "image/gif";
  if (prefix.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (prefix.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (prefix.startsWith("RIFF") && prefix.slice(8) === "WEBP") return "image/webp";
}

/** 用文件头识别原生格式。改了扩展名的动图也不转码，解码不了的原样交给 Agent。 */
export async function prepareImage(file: File, head: Uint8Array): Promise<File> {
  const mime = imageType(head);
  if (mime === "image/gif") return file;
  if (!mime && file.type && !file.type.startsWith("image/") && file.type !== "application/octet-stream") return file;
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    if (mime && scale === 1 && file.size <= MAX_IMAGE) return file;
    let width = Math.max(1, Math.round(image.width * scale));
    let height = Math.max(1, Math.round(image.height * scale));
    // 尽量保留透明度。PNG 仍超过原生大小限制时再用白底 JPEG。
    let type = mime === "image/jpeg" ? "image/jpeg" : "image/png";
    for (;;) {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d")!;
      if (type === "image/jpeg") {
        context.fillStyle = "white";
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(image, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type, quality: 0.88 });
      if (blob.size <= MAX_IMAGE) {
        const ext = type === "image/jpeg" ? ".jpg" : ".png";
        const name = type === mime ? file.name : file.name.replace(/\.[^.]+$/, "") + ext;
        return new File([blob], name, { type });
      }
      if (type === "image/jpeg") {
        width = Math.max(1, Math.floor(width * 0.8));
        height = Math.max(1, Math.floor(height * 0.8));
      }
      type = "image/jpeg";
    }
  } finally {
    image.close();
  }
}
