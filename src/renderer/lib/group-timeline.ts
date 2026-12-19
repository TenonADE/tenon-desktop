// 把连续的工具调用折叠成一组，组内只显示一行摘要。
import type { TimelineEntry, ToolEntry } from "../state/session-reducer";

export type ToolGroupItem = { kind: "tool-group"; key: string; tools: ToolEntry[] };
export type ThreadItem = TimelineEntry | ToolGroupItem;

/** 连续两个及以上的工具调用合成一组；单个工具保持原样。 */
export function groupTimeline(entries: readonly TimelineEntry[]): ThreadItem[] {
  const items: ThreadItem[] = [];
  let run: ToolEntry[] = [];
  const flush = () => {
    if (run.length === 1) items.push(run[0]!);
    if (run.length > 1) items.push({ kind: "tool-group", key: `group:${run[0]!.key}`, tools: run });
    run = [];
  };
  for (const entry of entries) {
    if (entry.kind === "tool") {
      run.push(entry);
      continue;
    }
    flush();
    items.push(entry);
  }
  flush();
  return items;
}

export interface ToolGroupSummary {
  /** 例如 "Read ×2 · Grep"，按首次出现的顺序。 */
  label: string;
  total: number;
  running: number;
  failed: number;
}

export function summarizeTools(tools: readonly ToolEntry[]): ToolGroupSummary {
  const counts = new Map<string, number>();
  let running = 0;
  let failed = 0;
  for (const tool of tools) {
    counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
    if (tool.status === "running") running++;
    if (tool.status === "failed") failed++;
  }
  const label = [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(" · ");
  return { label, total: tools.length, running, failed };
}
