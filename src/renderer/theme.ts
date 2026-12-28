// 渲染层的外观状态。深浅由主进程的 nativeTheme 控制，这里把主题写成 CSS 变量，把字号、背景、浓淡和工具图标写在 <html> 的 data-size、data-wall、data-relief、data-tone、data-tool-icons。
import { create } from "zustand";
import { DEFAULT_THEME, effectiveTone, themeCss, type ImportThemeResult, type ThemePreference, type ThemeState } from "../shared/theme";

export const useTheme = create<ThemeState>(() => DEFAULT_THEME);

/** 背景图片的长边上限，像素。 */
const IMAGE_SIZE = 2560;

const style = document.createElement("style");
/** 背景图片的 blob 地址。 */
let image: string | undefined;

function showImage(blob?: Blob): void {
  if (image) URL.revokeObjectURL(image);
  image = blob && URL.createObjectURL(blob);
}

function applyTheme(state: ThemeState): void {
  if (state.background !== "image") showImage();
  const veil = `color-mix(in srgb, var(--tn-wall-base) ${state.veil}%, transparent)`;
  style.textContent = themeCss(state) + (image ? `:root{--wall-image:linear-gradient(${veil}, ${veil}), url("${image}") center / cover;}` : "");
  // 放在 body 末尾，保证排在默认 token 的样式表之后。
  document.body.append(style);
  const { dataset } = document.documentElement;
  dataset.wall = state.background;
  dataset.relief = String(state.relief);
  dataset.tone = effectiveTone(state);
  if (state.size === "standard") delete dataset.size;
  else dataset.size = state.size;
  dataset.toolIcons = state.toolIcons;
  useTheme.setState(state);
}

/** 用图片作背景而还没读取时，先读回存着的那张。 */
async function applySaved(state: ThemeState): Promise<void> {
  const saved = state.background === "image" && !image && (await window.tenon!.getThemeImage());
  if (saved) showImage(new Blob([saved as BlobPart]));
  applyTheme(state);
}

export async function loadTheme(): Promise<void> {
  await applySaved((await window.tenon?.getTheme().catch(() => undefined)) ?? DEFAULT_THEME);
}

export async function changeTheme(change: Partial<ThemePreference>): Promise<void> {
  await applySaved(await window.tenon!.setTheme(change));
}

/** 缩小并压成 WebP，保存后用作背景。 */
export async function setWallImage(file: Blob): Promise<void> {
  const source = await createImageBitmap(file);
  const scale = Math.min(1, IMAGE_SIZE / Math.max(source.width, source.height));
  const canvas = new OffscreenCanvas(Math.round(source.width * scale), Math.round(source.height * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
  const state = await window.tenon!.setThemeImage(new Uint8Array(await blob.arrayBuffer()));
  showImage(blob);
  applyTheme(state);
}

export async function importTheme(): Promise<ImportThemeResult | null> {
  const result = await window.tenon!.importTheme();
  if (result?.ok) applyTheme(result.state);
  return result;
}

export async function removeTheme(id: string): Promise<void> {
  applyTheme(await window.tenon!.removeTheme(id));
}
