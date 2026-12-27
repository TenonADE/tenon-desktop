// 对话里的图片预览：模拟 daemon 怎么回应 ReadSessionImage。
import type { CommandResult, ReadSessionImage } from "@tenonade/protocol";
import { CHUNK, encodeBytes } from "../lib/attachments";
import { itemsOf, type MockDaemon } from "../lib/mock/mock-daemon";
import { drawPicture } from "./pictures";

/** 按文件名画一张图。缩略图一次给完，原图分段。 */
export function readSessionImage(daemon: MockDaemon, { sessionId, path, itemId, offset = 0 }: ReadSessionImage): CommandResult {
  const step = itemsOf(daemon.sessions.get(sessionId)!.log).find(({ id }) => id === itemId);
  const file = path ?? (step?.type === "tool" ? step.locations[0]?.path : undefined) ?? "图片.png";
  const bytes = drawPicture(file.split("/").at(-1)!);
  return {
    type: "SessionImageData", data: encodeBytes(bytes.subarray(offset, offset + CHUNK)), offset, size: bytes.length, mimeType: "image/png", version: "1",
  };
}
