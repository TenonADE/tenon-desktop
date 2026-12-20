// 工具条目的输出按纯文本拼出：命令和输出、各内容块依次排列。diff 用统一格式的 +/- 行显示。
import type { DiffContent, ToolContent, ToolItem } from "@tenonade/protocol";

const lines = (text: string, mark: string) =>
  text ? text.replace(/\n$/, "").split("\n").map((line) => mark + line) : [];

function diffText(diff: DiffContent): string {
  const hunks = diff.hunks.length > 0
    ? diff.hunks
    : [{ oldStart: 1, newStart: 1, oldText: diff.oldText ?? "", newText: diff.newText ?? "" }];
  return [
    `${diff.path}（+${diff.additions} −${diff.deletions}${diff.truncated ? "，已截断" : ""}）`,
    ...hunks.flatMap((hunk) => [
      `@@ -${hunk.oldStart} +${hunk.newStart} @@`,
      ...lines(hunk.oldText, "-"),
      ...lines(hunk.newText, "+"),
    ]),
  ].join("\n");
}

function contentText(content: ToolContent): string {
  if (content.type === "markdown") return content.text;
  if (content.type === "diff") return diffText(content);
  return `${content.title}：${content.uri}`;
}

export function toolOutput(item: ToolItem): string {
  const parts: string[] = [];
  if (item.kind === "execute") {
    if (item.command) parts.push(`$ ${item.command}`);
    if (item.output) parts.push(item.output.replace(/\n$/, ""));
    if (item.exitCode !== undefined) parts.push(`退出码 ${item.exitCode}`);
  }
  for (const content of item.content) parts.push(contentText(content));
  return parts.join("\n\n");
}
