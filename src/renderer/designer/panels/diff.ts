// 按行比较两份内容，给出 git 格式的 diff。
import type { Content } from "./folder";

type Line = [sign: " " | "-" | "+", text: string];

const linesOf = (text: string) => text.replace(/\n$/, "").split("\n");
const cache = new Map<string, Map<string, Line[]>>();
/** 中间不同的部分太长时不再逐行对齐，整段算成先删后加。 */
const LIMIT = 4_000_000;

function compare(before: string, after: string): Line[] {
  const saved = cache.get(before)?.get(after);
  if (saved) return saved;
  const a = before ? linesOf(before) : [];
  const b = after ? linesOf(after) : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const lines: Line[] = a.slice(0, start).map((text) => [" ", text]);
  if (left.length * right.length > LIMIT) lines.push(...left.map((text): Line => ["-", text]), ...right.map((text): Line => ["+", text]));
  else {
    const width = right.length + 1;
    // 从每个位置往后最长的相同行数。
    const same = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        same[i * width + j] = left[i] === right[j] ? same[(i + 1) * width + j + 1]! + 1 : Math.max(same[(i + 1) * width + j]!, same[i * width + j + 1]!);
      }
    }
    let [i, j] = [0, 0];
    while (i < left.length || j < right.length) {
      if (i < left.length && left[i] === right[j]) { lines.push([" ", left[i++]!]); j++; }
      else if (i < left.length && (j === right.length || same[(i + 1) * width + j]! >= same[i * width + j + 1]!)) lines.push(["-", left[i++]!]);
      else lines.push(["+", right[j++]!]);
    }
  }
  lines.push(...a.slice(a.length - end).map((text): Line => [" ", text]));
  if (!cache.has(before)) cache.set(before, new Map());
  cache.get(before)!.set(after, lines);
  return lines;
}

const isText = (content: Content | undefined) => content === undefined || typeof content === "string";

/** 增减的行数，二进制文件没有。 */
export function countLines(before: Content | undefined, after: Content | undefined): { additions?: number; deletions?: number } {
  if (!isText(before) || !isText(after)) return {};
  const lines = compare((before ?? "") as string, (after ?? "") as string);
  return { additions: lines.filter(([sign]) => sign === "+").length, deletions: lines.filter(([sign]) => sign === "-").length };
}

/** 没变的行占多大比例，用来认出改名。 */
export function similarity(before: Content, after: Content): number {
  if (typeof before !== "string" || typeof after !== "string") return before === after ? 1 : 0;
  const lines = compare(before, after);
  return lines.filter(([sign]) => sign === " ").length / lines.length;
}

export function patchOf(path: string, before: Content | undefined, after: Content | undefined): string {
  const head = `diff --git a/${path} b/${path}\n`;
  if (!isText(before) || !isText(after)) return `${head}Binary files a/${path} and b/${path} differ\n`;
  const lines = compare((before ?? "") as string, (after ?? "") as string);
  const near = lines.map(() => false);
  lines.forEach(([sign], at) => { if (sign !== " ") near.fill(true, Math.max(0, at - 3), at + 4); });
  let text = `${head}--- a/${path}\n+++ b/${path}\n`;
  let [oldAt, newAt] = [1, 1];
  for (let at = 0; at < lines.length;) {
    let end = at;
    while (end < lines.length && near[end] === near[at]) end++;
    const part = lines.slice(at, end);
    const [removed, added] = [part.filter(([sign]) => sign !== "+").length, part.filter(([sign]) => sign !== "-").length];
    if (near[at]) text += `@@ -${removed ? oldAt : 0},${removed} +${added ? newAt : 0},${added} @@\n${part.map(([sign, line]) => `${sign}${line}\n`).join("")}`;
    oldAt += removed;
    newAt += added;
    at = end;
  }
  return text;
}
