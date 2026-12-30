// 项目头像的字母、形状和背景色，规则见 ../design/SPEC.md 的“项目头像”，各端算出的要一致。

import type { ProjectImageBackground, ProjectLetterColor } from "@tenonade/protocol";
import { graphemes } from "./text";

// 从正方形四角各切去边长的 1 / (2 + √2)，使斜边和水平边等长。图标和文字共用坐标。
const cut = 100 / (2 + Math.SQRT2);
const far = 100 - cut;
export const OCTAGON = [
  [cut, 0], [far, 0], [100, cut], [100, far],
  [far, 100], [cut, 100], [0, far], [0, cut],
] as const;

/** 顺序不能改，自动分配按序号取。 */
export const AVATAR_COLORS: readonly ProjectLetterColor[] = ["blue", "indigo", "pink", "violet", "teal", "green", "olive", "slate"];

/** 路径最后一段，也是没改过名时的项目名。 */
export const folderName = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? "";

/** 按文件夹名分配：32 位 FNV-1a 的最高 3 位。 */
export function avatarColor(path: string): ProjectLetterColor {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(folderName(path))) hash = Math.imul(hash ^ byte, 0x01000193);
  return AVATAR_COLORS[hash >>> 29]!;
}

/** 项目名最后一段的前两个字母，中文名取第一个字。 */
export function initials(name: string): string {
  const last = name.split(/[-_.\s]+/).findLast(Boolean);
  if (!last) return graphemes(name).slice(0, 2).join("");
  const ascii = /^[a-z\d]{1,2}/i.exec(last)?.[0];
  return ascii ? ascii[0]!.toUpperCase() + ascii.slice(1).toLowerCase() : graphemes(last)[0]!;
}

export const avatarGradient = (color: ProjectLetterColor) =>
  `linear-gradient(var(--tn-avatar-${color}-from), var(--tn-avatar-${color}-to))`;

export const imageFill = (background?: ProjectImageBackground | null) =>
  background ? `var(--tn-avatar-image-${background})` : "transparent";

/** 方格仅用于裁剪框和透明色块，成品不画方格。 */
export const previewFill = (background?: ProjectImageBackground | null) =>
  background ? imageFill(background) :
    "repeating-conic-gradient(var(--tn-avatar-image-tile) 0 25%, var(--tn-avatar-image-light) 0 50%) 0 0 / 10px 10px";
