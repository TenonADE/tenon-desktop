// 把连续的工具调用折叠成一组，组内只显示一行摘要。
import type { SessionItem, ToolItem } from "@tenonade/protocol";

export type ToolGroupItem = { type: "tool-group"; id: string; tools: ToolItem[] };
export type ThreadItem = SessionItem | ToolGroupItem;

/** 连续两个及以上的工具调用合成一组；单个工具保持原样。 */
export function groupTimeline(items: readonly SessionItem[]): ThreadItem[] {
  const out: ThreadItem[] = [];
  let run: ToolItem[] = [];
  const flush = () => {
    if (run.length === 1) out.push(run[0]!);
    if (run.length > 1) out.push({ type: "tool-group", id: `group:${run[0]!.id}`, tools: run });
    run = [];
  };
  for (const item of items) {
    if (item.type === "tool") {
      run.push(item);
      continue;
    }
    flush();
    out.push(item);
  }
  flush();
  return out;
}

export interface ToolGroupSummary {
  /** 例如 "read ×2 · search"，按首次出现的顺序。 */
  label: string;
  total: number;
  running: number;
  failed: number;
}

export function summarizeTools(tools: readonly ToolItem[]): ToolGroupSummary {
  const counts = new Map<string, number>();
  let running = 0;
  let failed = 0;
  for (const tool of tools) {
    counts.set(tool.kind, (counts.get(tool.kind) ?? 0) + 1);
    if (tool.status === "pending" || tool.status === "running") running++;
    if (tool.status === "failed") failed++;
  }
  const label = [...counts].map(([kind, count]) => (count > 1 ? `${kind} ×${count}` : kind)).join(" · ");
  return { label, total: tools.length, running, failed };
}
