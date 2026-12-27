// 对话里的图片预览：模拟 daemon 怎么回应 ReadSessionImage，以及协议仓暂时缺的部分怎么绕过。
import type { Command, CommandResult } from "@tenonade/protocol";
import { CHUNK, encodeBytes } from "../lib/attachments";
import { ProtocolClient } from "../lib/client";
import { itemsOf, type MockDaemon } from "../lib/mock/mock-daemon";
import { drawPicture } from "./pictures";

/** 协议补上后去掉，改用 @tenonade/protocol 里的 ReadSessionImage。 */
export interface ReadSessionImage {
  type: "ReadSessionImage";
  sessionId: string;
  path?: string;
  itemId?: string;
  /** 读原图时才带。 */
  version?: string;
  offset?: number;
}

/** 按文件名画一张图。缩略图一次给完，原图分段。 */
export function readSessionImage(daemon: MockDaemon, command: Command): CommandResult {
  const { sessionId, path, itemId, offset = 0 } = command as unknown as ReadSessionImage;
  const step = itemsOf(daemon.sessions.get(sessionId)!.log).find(({ id }) => id === itemId);
  const file = path ?? (step?.type === "tool" ? step.locations[0]?.path : undefined) ?? "图片.png";
  const bytes = drawPicture(file.split("/").at(-1)!);
  return {
    type: "SessionImageData", data: encodeBytes(bytes.subarray(offset, offset + CHUNK)), offset, size: bytes.length, mimeType: "image/png", version: "1",
  } as unknown as CommandResult;
}

/** 协议还不认识 sessionImages、SessionImageData 和子助手的名字、工具数、用时，解码时会丢掉，这里补回来。协议补上后去掉。 */
export function keepUnknownFields(): void {
  const proto = ProtocolClient.prototype;
  const onLine = proto["onLine"];
  const onStreamData = proto["onStreamData"];
  let raw: { type: string; requestId: string; result: CommandResult; features?: { sessionImages?: boolean }; event: { item: object } };
  proto["onLine"] = function (this: ProtocolClient, link, line) {
    raw = JSON.parse(line);
    if (raw.type === "Response" && (raw.result.type as string) === "SessionImageData") return this["take"](link, raw.requestId)?.resolve(raw.result);
    onLine.call(this, link, line);
    if (raw.type === "Welcome") Object.assign(this.features, { sessionImages: !!raw.features?.sessionImages });
  };
  proto["onStreamData"] = function (this: ProtocolClient, link, streamId, event) {
    if ((event.type === "ItemAdded" || event.type === "ItemUpdated") && event.item.type === "subagent") Object.assign(event.item, raw.event.item);
    onStreamData.call(this, link, streamId, event);
  };
}
