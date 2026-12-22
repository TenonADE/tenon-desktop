import { afterEach, expect, it, vi } from "vitest";
import { prepareImage } from "./attachments";

afterEach(() => { vi.unstubAllGlobals(); });

const head = (file: File) => file.slice(0, 12).arrayBuffer().then((data) => new Uint8Array(data));
const pngHeader = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function image(w: number, h: number, largePng = false) {
  const close = vi.fn<() => void>();
  const decode = vi.fn<() => Promise<Partial<ImageBitmap>>>(async () => ({ width: w, height: h, close }));
  const outputs: { width: number; height: number; type: string }[] = [];
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("OffscreenCanvas", class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { fillRect() {}, drawImage() {} }; }
    async convertToBlob({ type }: { type: string }) {
      outputs.push({ width: this.width, height: this.height, type });
      return new Blob([largePng && type === "image/png" ? new Uint8Array(4 * 1024 * 1024) : "image"], { type });
    }
  });
  return { decode, outputs, close };
}

it("长边缩到 2000，另一边等比，保留小图，释放解码资源", async () => {
  const file = new File([pngHeader], "shot.png", { type: "image/png" });
  const big = image(1500, 3000);
  const shrunk = await prepareImage(file, await head(file));
  expect(shrunk.name).toBe(file.name);
  expect(big.outputs).toEqual([{ width: 1000, height: 2000, type: "image/png" }]);
  expect(big.close).toHaveBeenCalledOnce();
  const small = image(2000, 100);
  expect(await prepareImage(file, await head(file))).toBe(file);
  expect(small.close).toHaveBeenCalledOnce();
});

it("原图超过 3.75 MiB 也处理，PNG 仍过大时改为 JPEG", async () => {
  const file = new File([pngHeader, new Uint8Array(3.75 * 1024 * 1024)], "shot.png", { type: "image/png" });
  const { outputs } = image(1800, 1700, true);
  expect(await prepareImage(file, await head(file))).toMatchObject({ name: "shot.jpg", type: "image/jpeg" });
  expect(outputs.map(({ type }) => type)).toEqual(["image/png", "image/jpeg"]);
});

it("按内容保留 GIF，其他能解码的图片转 PNG，解码失败原样保留", async () => {
  const gif = new File(["GIF89a"], "test.bin", { type: "image/other" });
  const { decode } = image(4000, 1000);
  expect(await prepareImage(gif, await head(gif))).toBe(gif);
  expect(decode).not.toHaveBeenCalled();
  const bmp = new File(["BM"], "test.bmp", { type: "image/bmp" });
  expect(await prepareImage(bmp, await head(bmp))).toMatchObject({ type: "image/png", name: "test.png" });
  decode.mockRejectedValueOnce(new Error("broken image"));
  expect(await prepareImage(bmp, await head(bmp))).toBe(bmp);
});
