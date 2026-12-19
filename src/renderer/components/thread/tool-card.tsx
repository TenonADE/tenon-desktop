import { Check, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { summarizeTools, type ToolGroupItem } from "@/lib/group-timeline";
import type { ToolEntry } from "@/state/session-reducer";

function ToolStatusIcon({ status }: { status: ToolEntry["status"] }) {
  if (status === "running") return <Spinner className="size-3 text-status-running" />;
  if (status === "failed") return <X className="size-3.5 text-status-error" />;
  return <Check className="size-3.5 text-status-success" />;
}

export function ToolCard({ item }: { item: ToolEntry }) {
  const [open, setOpen] = useState(false);
  const canOpen = Boolean(item.output);
  return (
    <div className="py-0.5">
      <button
        type="button"
        disabled={!canOpen}
        onClick={() => setOpen(!open)}
        className="group flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-fg-muted hover:bg-hover disabled:hover:bg-transparent"
      >
        <ToolStatusIcon status={item.status} />
        <span className="font-medium text-fg">{item.name}</span>
        {item.input && <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.input}</span>}
        {canOpen && <ChevronRight className={cn("ml-auto size-3.5 shrink-0 transition-transform", open && "rotate-90")} />}
      </button>
      {open && item.output && (
        <pre className="selectable mt-1 mb-1 ml-6 max-h-64 overflow-auto rounded-md bg-code px-3 py-2 font-mono text-xs whitespace-pre-wrap text-fg-muted">
          {item.output}
        </pre>
      )}
    </div>
  );
}

/** 连续的工具调用折叠成一行摘要，点开看每一个。 */
export function ToolGroup({ item }: { item: ToolGroupItem }) {
  const [open, setOpen] = useState(false);
  const summary = summarizeTools(item.tools);
  return (
    <div className="py-0.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-fg-muted hover:bg-hover"
      >
        {summary.running > 0 ? (
          <Spinner className="size-3 text-status-running" />
        ) : (
          <ToolStatusIcon status={summary.failed > 0 ? "failed" : "success"} />
        )}
        <span className="font-medium text-fg">{summary.total} 个工具调用</span>
        <span className="min-w-0 flex-1 truncate text-xs">{summary.label}</span>
        {summary.failed > 0 && <span className="text-xs text-status-error">{summary.failed} 个失败</span>}
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="ml-3 border-l border-line pl-2">
          {item.tools.map((tool) => (
            <ToolCard key={tool.key} item={tool} />
          ))}
        </div>
      )}
    </div>
  );
}
