import { PreviewCard } from "@base-ui/react/preview-card";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { selectSession } from "@/state/actions";
import { sessionRuntimeLabel, useApp } from "@/state/store";
import { previewHandle } from "./task-preview";

export const useTaskAgent = (id: string) => useApp((state) => sessionRuntimeLabel(state, id));

/** 点开任务的按钮，停留片刻显示预览卡。 */
export function TaskTrigger({ id, selected, requestId, className, style, children }: {
  id: string; selected: boolean; requestId?: string; className: string; style?: CSSProperties; children: ReactNode;
}) {
  return (
    <PreviewCard.Trigger
      handle={previewHandle}
      payload={id}
      delay={600}
      closeDelay={150}
      render={<button type="button" data-session-id={id} />}
      onClick={() => {
        previewHandle.close();
        // 点子 Agent 的待办时选中对应请求，不让其他待答提问抢走阅读位置。
        selectSession(id, requestId, !!requestId);
      }}
      aria-current={selected || undefined}
      className={cn("flex rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset", className)}
      style={style}
    >
      {children}
    </PreviewCard.Trigger>
  );
}
