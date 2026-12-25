// 项目头像的字母和背景色，规则见 ../design/SPEC.md 的“项目头像”，各端算出的要一致。
import type { Project } from "@tenonade/protocol";

/** 顺序不能改，自动分配按序号取。 */
export const AVATAR_COLORS = ["blue", "indigo", "pink", "violet", "teal", "green", "olive", "slate"] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

/** 按文件夹名自动分配：32 位 FNV-1a 的最高 3 位。 */
export function autoColor(folder: string): AvatarColor {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(folder)) hash = Math.imul(hash ^ byte, 0x01000193);
  return AVATAR_COLORS[hash >>> 29]!;
}

/** 路径最后一段，也是没改过名时的项目名。 */
export const folderName = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? "";

/** 用户选过就用选的，不认识的颜色按没选算。 */
export const avatarColor = ({ color, path }: Pick<Project, "color" | "path">): AvatarColor =>
  AVATAR_COLORS.find((item) => item === color) ?? autoColor(folderName(path));

/** 项目名最后一段的前两个字母，中文名取第一个字。 */
export function initials(name: string): string {
  const last = name.split(/[-_.\s]+/).findLast(Boolean) ?? name;
  const [first = "", second = ""] = last;
  return /[a-z\d]/i.test(first) ? first.toUpperCase() + (/[a-z\d]/i.test(second) ? second.toLowerCase() : "") : first;
}
