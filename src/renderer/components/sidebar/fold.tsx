import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { idsOf, type TaskNode } from "@/lib/sidebar-groups";
import { useApp } from "@/state/store";

/** 是否在收起的内容里。 */
export const Folded = createContext(false);

/** 高度随内容展开、收起。收起后内容不可见，也不能用键盘聚焦；当前打开的对话在 nodes 里时，由 renderKept 单独留一行。 */
export function Fold({ open, nodes, renderKept, children }: {
  open: boolean; nodes: TaskNode[]; renderKept(node: TaskNode, top: boolean): ReactNode; children: ReactNode;
}) {
  const folded = useContext(Folded);
  const kept = useApp((state) => !open && state.selectedId && idsOf(nodes).includes(state.selectedId) ? state.selectedId : undefined);
  return (
    <>
      <div className={cn("grid transition-[grid-template-rows,visibility]", open ? "grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}>
        <div className="min-h-0 overflow-hidden"><Folded value={folded || !open}>{children}</Folded></div>
      </div>
      {kept && <ul>{renderKept({ id: kept, children: [] }, nodes.some(({ id }) => id === kept))}</ul>}
    </>
  );
}
