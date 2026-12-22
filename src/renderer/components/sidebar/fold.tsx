import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** 高度随内容展开、收起。收起后内容不可见，也不能用键盘聚焦。 */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid transition-[grid-template-rows,visibility]", open ? "grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
