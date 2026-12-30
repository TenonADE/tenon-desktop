// 把用户选的图片裁成正方形，压到能当头像上传的大小。
import { decodeBytes, encodeBytes, imageType } from "./attachments";

/** daemon 接受的上限。 */
export const MAX_AVATAR = 64 * 1024;
export const MAX_ZOOM = 4;
/** 成品边长的上限，像素。 */
const SIZE = 256;

interface Size { width: number; height: number }

/** 选取范围：放大倍数，1 为短边占满；x、y 是中心在原图上的像素位置。 */
export interface CropView { zoom: number; x: number; y: number; minZoom?: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const centerOf = ({ width, height }: Size): CropView => ({ zoom: 1, x: width / 2, y: height / 2 });

/** 只检测实际像素，带 alpha 通道的照片也可能完全不透明。 */
export function imageTransparency(image: ImageBitmap): boolean {
  const context = new OffscreenCanvas(SIZE, SIZE).getContext("2d")!;
  context.drawImage(image, 0, 0, SIZE, SIZE);
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  let transparent = false, visible = false;
  for (let i = 3; i < data.length; i += 4) {
    transparent ||= data[i]! < 255;
    visible ||= data[i]! > 0;
    if (visible && transparent) return true;
  }
  if (!visible) throw new Error("Empty avatar image");
  return false;
}

/** 透明标志按长边居中留白，重开时保留已裁好的构图。 */
export function projectCrop(image: Size, transparent: boolean, saved = false): CropView {
  if (!transparent) return centerOf(image);
  const ratio = Math.min(image.width, image.height) / Math.max(image.width, image.height);
  return { ...centerOf(image), minZoom: 0.5 * ratio, zoom: saved ? 1 : 0.74 * ratio };
}

/** 选取的边长，原图的像素。 */
export const sideOf = ({ width, height }: Size, { zoom }: CropView) => Math.min(width, height) / zoom;

/** 图片大于裁剪框时铺满，小于裁剪框时允许在留白内移动。 */
export function fitView(image: Size, view: CropView): CropView {
  const zoom = clamp(view.zoom, view.minZoom ?? 1, MAX_ZOOM);
  const half = sideOf(image, { ...view, zoom }) / 2;
  const fit = (x: number, length: number) => clamp(x, Math.min(half, length - half), Math.max(half, length - half));
  return { ...view, zoom, x: fit(view.x, image.width), y: fit(view.y, image.height) };
}

/** 把选取的范围画满 size 见方的画布。 */
export function drawCrop(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, image: ImageBitmap, view: CropView, size: number): void {
  const scale = size / sideOf(image, view);
  context.clearRect(0, 0, size, size);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, size / 2 - view.x * scale, size / 2 - view.y * scale, image.width * scale, image.height * scale);
}

/** 裁剪框：以选取的范围为中心画出整张图，圆外压暗，能看到会裁掉什么。 */
export function drawFrame(context: CanvasRenderingContext2D, image: ImageBitmap, view: CropView, width: number, height: number): void {
  const scale = height / sideOf(image, view);
  context.clearRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, width / 2 - view.x * scale, height / 2 - view.y * scale, image.width * scale, image.height * scale);
  const circle = new Path2D();
  circle.arc(width / 2, height / 2, height / 2 - 2, 0, Math.PI * 2);
  const outside = new Path2D(circle);
  outside.rect(0, 0, width, height);
  context.fillStyle = "#0009";
  context.fill(outside, "evenodd");
  context.strokeStyle = "#fff";
  context.lineWidth = 3;
  context.stroke(circle);
}

/** data 是 base64，size 是边长。WebP 保留透明。先降质量，还放不下再缩小。 */
export async function encodeAvatar(image: ImageBitmap, view: CropView): Promise<{ data: string; size: number }> {
  for (let size = Math.max(1, Math.round(Math.min(SIZE, sideOf(image, view)))); ; size = Math.floor(size * 0.8)) {
    const canvas = new OffscreenCanvas(size, size);
    drawCrop(canvas.getContext("2d")!, image, view, size);
    for (const quality of [0.92, 0.84, 0.76, 0.68, 0.6]) {
      const blob = await canvas.convertToBlob({ type: "image/webp", quality });
      if (blob.size <= MAX_AVATAR) return { data: encodeBytes(new Uint8Array(await blob.arrayBuffer())), size };
    }
  }
}

/** 图片的 data URL，格式按文件头判断。 */
export const imageUrl = (data: string) => `data:${imageType(decodeBytes(data.slice(0, 16)))};base64,${data}`;
