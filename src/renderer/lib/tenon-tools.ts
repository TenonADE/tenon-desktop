// Tenon 自己的工具在界面上的说法。各 Agent 给工具起的名字不同，用户自己装的 MCP 工具不在这里，照原名显示。
import type { ToolItem } from "@tenonade/protocol";
import { hasMessage, t } from "../i18n";

/** Claude 是 mcp__tenon__delegate，Grok 是 tenon__delegate，Codex 是 tenon / delegate。 */
const NAME = /^(?:mcp__tenon__|tenon__|tenon \/ )([a-z_]+)$/;

export const tenonToolName = (title: string) => NAME.exec(title)?.[1];

/** Tenon 工具的说法，其他工具返回 undefined。同一个工具能做几件事时按 op 区分。 */
export function tenonTool({ title, rawInput }: Pick<ToolItem, "title" | "rawInput">): string | undefined {
  const name = tenonToolName(title);
  if (!name) return;
  const op = rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput.op : undefined;
  const key = [`tenonTool.${name}.${String(op)}`, `tenonTool.${name}`].find(hasMessage);
  return key && t(key);
}
