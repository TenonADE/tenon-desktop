// 项目头像的字母和背景色，规则见 ../design/SPEC.md 的“项目头像”，各端算出的要一致。

/** 顺序不能改，自动分配按序号取。 */
const AVATAR_COLORS = ["blue", "indigo", "pink", "violet", "teal", "green", "olive", "slate"] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

/** 路径最后一段，也是没改过名时的项目名。 */
export const folderName = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? "";

/** 按文件夹名分配：32 位 FNV-1a 的最高 3 位。 */
export function avatarColor(path: string): AvatarColor {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(folderName(path))) hash = Math.imul(hash ^ byte, 0x01000193);
  return AVATAR_COLORS[hash >>> 29]!;
}

/** 项目名最后一段的前两个字母，中文名取第一个字。 */
export function initials(name: string): string {
  const last = name.split(/[-_.\s]+/).findLast(Boolean) ?? name;
  const [first = "", second = ""] = last;
  return /[a-z\d]/i.test(first) ? first.toUpperCase() + (/[a-z\d]/i.test(second) ? second.toLowerCase() : "") : first;
}

export const avatarGradient = (color: AvatarColor) =>
  `linear-gradient(var(--tn-avatar-${color}-from), var(--tn-avatar-${color}-to))`;
