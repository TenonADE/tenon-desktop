import { ChevronRight } from "lucide-react";
import { HarnessMark } from "@/components/harness-mark";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { TaskNode } from "@/lib/sidebar-groups";
import { toggleFolded, useShell } from "@/state/shell";
import { selectRowStatus, useApp } from "@/state/store";
import { Fold } from "./fold";
import { StatusSlot } from "./status-slot";
import { TaskActions, yieldToMenu } from "./task-actions";
import { TaskTrigger, useTaskAgent } from "./task-trigger";

/** 图标左缘：第一层与项目名对齐，每深一层再缩进 22。 */
const indent = (depth: number) => 30 + depth * 22;

/** 父子之间的树线，从父任务图标正下方拐到子任务图标前。 */
function Branch({ depth, last }: { depth: number; last: boolean }) {
  const left = indent(depth - 1) + 7;
  return (
    <>
      <span aria-hidden className="absolute top-0 h-[15px] w-2 rounded-bl-sm border-b border-l border-line-strong" style={{ left }} />
      {!last && <span aria-hidden className="absolute inset-y-0 border-l border-line-strong" style={{ left }} />}
    </>
  );
}

export function TaskItem({ node: { id, children }, depth = 0, last = false }: { node: TaskNode; depth?: number; last?: boolean }) {
  const t = useT();
  const title = useApp((state) => state.sessions[id]?.session?.title) || t("common.unnamedSession");
  const agent = useTaskAgent(id);
  const selected = useApp((state) => state.selectedId === id);
  const status = useApp((state) => selectRowStatus(state, id));
  const open = useShell((state) => !state.folded[id]);
  return (
    <li className="relative flex flex-col">
      {depth > 0 && <Branch depth={depth} last={last} />}
      <div data-row className="group relative mb-0.5 h-7.5">
        <TaskActions
          id={id} pinnable={depth === 0} className="h-full" buttonClass="top-[5px] right-1.5"
          inputClass="inset-y-0.5 right-1" inputStyle={{ left: indent(depth) + 20 }}
        >
          <TaskTrigger
            id={id} selected={selected}
            className={cn(
              "size-full min-w-0 items-center gap-2 pr-2",
              selected ? "bg-selected text-fg" : "text-fg-body group-hover:text-fg",
              status === "unread" && !selected && "font-medium text-fg",
            )}
            style={{ paddingLeft: indent(depth) }}
          >
            <HarnessMark name={agent} className="size-4 shrink-0 text-fg-subtle" />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className={cn("flex shrink-0", yieldToMenu)}><StatusSlot status={status} /></span>
          </TaskTrigger>
        </TaskActions>
        {children.length > 0 && (
          <button
            type="button"
            aria-label={t("sidebar.subtasks", { name: title })}
            aria-expanded={open}
            onClick={() => toggleFolded(id)}
            className={cn(
              "absolute top-[5px] flex size-5 items-center justify-center rounded-sm text-fg-subtle outline-none hover:bg-selected hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus",
              open && "opacity-0 group-hover:opacity-100",
            )}
            style={{ left: indent(depth) - 22 }}
          >
            <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </button>
        )}
        {children.length > 0 && open && (
          <span aria-hidden className="absolute top-[23px] h-[9px] border-l border-line-strong" style={{ left: indent(depth) + 7 }} />
        )}
      </div>
      {children.length > 0 && (
        <Fold open={open}>
          <ul>
            {children.map((child, index) => (
              <TaskItem key={child.id} node={child} depth={depth + 1} last={index === children.length - 1} />
            ))}
          </ul>
        </Fold>
      )}
    </li>
  );
}
