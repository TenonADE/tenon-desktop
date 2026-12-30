import type { ReadSessionImage, SessionImageData } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { connections, type Connection } from "./connections";
import { readOriginal, readThumbnail } from "./session-images";

type Request = (command: ReadSessionImage) => Promise<SessionImageData>;
const target = { path: "/tmp/preview.png", replyId: "reply" };
const base = { type: "ReadSessionImage", sessionId: "s", ...target };
const thumb: SessionImageData = { type: "SessionImageData", mimeType: "image/png", version: "v1", offset: 0, size: 8, data: "iVBORw0KGgo=" };

afterEach(() => { connections.delete("local"); });

it("回复图片先取缩略图，点开后按同一回复和版本分段读取原图", async () => {
  const request = vi.fn<Request>(async ({ version, offset }) => {
    if (!version) return thumb;
    return offset ? { ...thumb, offset, size: 10, data: "AQI=" } : { ...thumb, size: 10 };
  });
  connections.set("local", { client: { request } } as unknown as Connection);
  const preview = await readThumbnail("local", "s", target);
  expect(preview.blob.size).toBe(thumb.size);
  expect(request).toHaveBeenCalledExactlyOnceWith(base);
  const image = await readOriginal("local", "s", target, preview.version);
  expect(image.size).toBe(10);
  expect(request.mock.calls.map(([command]) => command)).toEqual([
    base, { ...base, version: "v1", offset: 0 }, { ...base, version: "v1", offset: 8 },
  ]);
});

it("插图沿用已显示的版本，文件发生变化时不打开其他图片", async () => {
  const request = vi.fn<Request>(async () => ({ ...thumb, version: "v2" }));
  connections.set("local", { client: { request } } as unknown as Connection);
  await expect(readOriginal("local", "s", target, "v1")).rejects.toThrow(t("file.invalidData"));
  expect(request).toHaveBeenCalledExactlyOnceWith({ ...base, version: "v1", offset: 0 });
});
