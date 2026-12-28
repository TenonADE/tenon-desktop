// 工具条目展开后的内容：命令和输出合成一段，改动、图片和引用各一段。
import type { DiffContent, RefContent, ToolItem } from "@tenonade/protocol";
import { unwrapShell } from "./shell";
import { tenonToolName } from "./tenon-tools";

export type ToolSection =
  | { type: "memory"; id: string; text: string; projectId?: string }
  /** 命令去掉了 shell 外壳，退出码只在不为 0 时给出。没有命令的工具只有输出。 */
  | { type: "run"; command?: string; cwd?: string; output: string; exitCode?: number }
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
  const { command, cwd, exitCode } = item;
  if (item.kind === "execute") {
    // 命令之外的说明（例如被拒绝的原因）接在输出后面。
    const output = [item.output ?? "", ...item.content.map((content) => (content.type === "markdown" ? content.text : ""))]
      .filter(Boolean).map((text) => preview(text).replace(/\n$/, "")).join("\n\n");
    if (command || output || exitCode) {
      sections.push({ type: "run", ...(command && { command: unwrapShell(command) }), ...(command && cwd && { cwd }), output, ...(exitCode && { exitCode }) });
    }
  }
  for (const [index, content] of item.content.entries()) {
    if (content.type === "markdown") {
      if (item.kind !== "execute" && content.text) sections.push({ type: "run", output: preview(content.text) });
    } else if (content.type === "diff") sections.push({ type: "diff", diff: content });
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
