// Tenon 发布的 SemVer 子集。内容摘要只标识运行时，不参与排序。
export const channels = ["stable", "beta", "alpha"] as const;
export type UpdateChannel = typeof channels[number];

export function parseVersion(value: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta)\.([1-9]\d*))?(?:\+([a-f0-9]{12}))?$/.exec(value);
  if (!match) return;
  const [, major, minor, patch, stage, number, digest] = match;
  const channel = (stage ?? "stable") as UpdateChannel;
  const order = [Number(major), Number(minor), Number(patch), -channels.indexOf(channel), Number(number ?? 0)];
  if (!order.every(Number.isSafeInteger)) return;
  return { base: [major, minor, patch].join("."), channel, number, digest, order };
}

export function newerThan(next: string, current: string) {
  const a = parseVersion(next), b = parseVersion(current);
  if (!a || !b) return false;
  for (const [i, n] of a.order.entries()) {
    if (n !== b.order[i]) return n > b.order[i]!;
  }
  return false;
}
