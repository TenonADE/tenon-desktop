import type { ItemStatus, ToolItem } from "@tenonade/protocol";
import { Check, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { summarizeTools, type ToolGroupItem } from "@/lib/group-timeline";
import { toolOutput } from "@/lib/tool-output";
import { useT } from "@/i18n";

function ToolStatusIcon({ status }: { status: ItemStatus }) {
  if (status === "pending" || status === "running") return <Spinner className="size-3 text-status-running" />;
  if (status === "failed") return <X className="size-3.5 text-status-error" />;
  if (status === "cancelled") return <X className="size-3.5 text-fg-subtle" />;
  return <Check className="size-3.5 text-status-success" />;
}

export function ToolCard({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const output = toolOutput(item);
  const canOpen = output.length > 0;
  return (
    <div className="py-0.5">
      <button
        type="button"
        disabled={!canOpen}
        onClick={() => setOpen(!open)}
        className="group flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-fg-muted hover:bg-hover disabled:hover:bg-transparent"
      >
        <ToolStatusIcon status={item.status} />
        <span className="min-w-0 truncate font-medium text-fg">{item.title}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.kind}</span>
        {canOpen && <ChevronRight className={cn("ml-auto size-3.5 shrink-0 transition-transform", open && "rotate-90")} />}
      </button>
      {open && canOpen && (
        <pre className="selectable mt-1 mb-1 ml-6 max-h-64 overflow-auto rounded-md bg-code px-3 py-2 font-mono text-xs whitespace-pre-wrap text-fg-muted">
          {output}
        </pre>
      )}
    </div>
  );
}

/** 连续的工具调用折叠成一行摘要，点开看每一个。 */
export function ToolGroup({ item }: { item: ToolGroupItem }) {
  const t = useT();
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
          <ToolStatusIcon status={summary.failed > 0 ? "failed" : "completed"} />
        )}
        <span className="font-medium text-fg">{t("tool.callCount", { count: summary.total })}</span>
        <span className="min-w-0 flex-1 truncate text-xs">{summary.label}</span>
        {summary.failed > 0 && <span className="text-xs text-status-error">{t("tool.failedCount", { count: summary.failed })}</span>}
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="ml-3 border-l border-line pl-2">
          {item.tools.map((tool) => (
            <ToolCard key={tool.id} item={tool} />
          ))}
        </div>
      )}
    </div>
  );
}
