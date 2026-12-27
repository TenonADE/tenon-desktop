// 工具条目展开后的内容：命令、输出、改动和引用分段，每段可单独复制。
import type { DiffContent, RefContent, ToolItem } from "@tenonade/protocol";
import { tenonToolName } from "./tenon-tools";

export type ToolSection =
  | { type: "memory"; id: string; text: string; projectId?: string }
  | { type: "command"; text: string; cwd?: string }
  | { type: "output"; text: string; exitCode?: number }
  | { type: "diff"; diff: DiffContent }
  | { type: "image"; name: string; itemId: string; contentIndex?: number }
  | { type: "link"; link: RefContent };

export interface DiffLine {
  mark: "+" | "-" | "@";
  /** 新文件（删除行为旧文件）里的行号。 */
  number?: number;
  text: string;
}

const linesOf = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);

/** 协议的 hunk 只含改动行，不含上下文；没有 hunk 时把新旧全文各当成一段。 */
export function diffLines(diff: DiffContent): DiffLine[] {
  const hunks = diff.hunks.length > 0 ? diff.hunks
    : [{ oldStart: 1, newStart: 1, oldText: diff.oldText ?? "", newText: diff.newText ?? "" }];
  return hunks.flatMap(({ oldStart, newStart, oldText, newText }, at): DiffLine[] => [
    ...(at > 0 ? [{ mark: "@" as const, text: `@@ -${oldStart} +${newStart} @@` }] : []),
    ...linesOf(oldText).map((text, i) => ({ mark: "-" as const, number: oldStart + i, text })),
    ...linesOf(newText).map((text, i) => ({ mark: "+" as const, number: newStart + i, text })),
  ]);
}

export const diffText = (diff: DiffContent) =>
  diffLines(diff).map((line) => (line.mark === "@" ? line.text : line.mark + line.text)).join("\n");

export function toolSections(item: ToolItem, images = false): ToolSection[] {
  // 成功回执只有 id 和操作名。展示当时提交的正文，后续覆盖或删除不影响回看。
  const input = item.rawInput;
  if (item.status === "completed" && tenonToolName(item.title) === "memory_item" &&
    input && typeof input === "object" && !Array.isArray(input) && (input.op === "create" || input.op === "update") &&
    typeof input.id === "string" && typeof input.content === "string" && input.content) {
    return [{ type: "memory", id: input.id, text: input.content, ...(typeof input.projectId === "string" && { projectId: input.projectId }) }];
  }
  const sections: ToolSection[] = [];
  function preview(text: string) {
    if (!item.outputTruncated) return text;
    const chars = Array.from(text);
    return chars.length === 1024 ? chars.slice(0, 512).join("") + "\n…\n" + chars.slice(512).join("") : text;
  }
  if (item.kind === "execute") {
    if (item.command) sections.push({ type: "command", text: item.command, ...(item.cwd ? { cwd: item.cwd } : {}) });
    if (item.output || item.exitCode !== undefined) {
      sections.push({
        type: "output", text: preview(item.output ?? "").replace(/\n$/, ""),
        ...(item.exitCode !== undefined ? { exitCode: item.exitCode } : {}),
      });
    }
  }
  for (const [index, content] of item.content.entries()) {
    if (content.type === "markdown") sections.push({ type: "output", text: preview(content.text) });
    else if (content.type === "diff") sections.push({ type: "diff", diff: content });
    else if (content.uri.startsWith("tenon-image:")) {
      if (images && item.status === "completed") sections.push({ type: "image", itemId: item.id, name: content.title, contentIndex: index });
    } else sections.push({ type: "link", link: content });
  }
  const path = item.locations[0]?.path;
  if (images && item.kind === "read" && item.status === "completed" && item.locations.length === 1 &&
      path && (item.title === "image_view" || /\.(?:png|gif|webp|jpe?g)$/i.test(path)) && !sections.some(s => s.type === "image")) {
    sections.unshift({ type: "image", name: path.split("/").at(-1)!, itemId: item.id });
  }
  return sections;
}
