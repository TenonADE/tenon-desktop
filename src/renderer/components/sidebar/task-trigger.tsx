import { PreviewCard } from "@base-ui/react/preview-card";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { selectSession } from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { sessionRuntimeLabel, useApp } from "@/state/store";
import { previewHandle } from "./task-preview";

export const useTaskAgent = (id: string) => useApp((state) => {
  const slice = state.sessions[id];
  return slice ? sessionRuntimeLabel(state, slice.session?.runtimeId, currentPeer(slice)) : "";
});

/** 点开任务的按钮，停留片刻显示预览卡。 */
export function TaskTrigger({ id, selected, className, style, children }: {
  id: string; selected: boolean; className: string; style?: CSSProperties; children: ReactNode;
}) {
  return (
    <PreviewCard.Trigger
      handle={previewHandle}
      payload={id}
      delay={600}
      closeDelay={150}
      render={<button type="button" />}
      onClick={() => {
        previewHandle.close();
        selectSession(id);
      }}
      aria-current={selected || undefined}
      className={cn("flex rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset", className)}
      style={style}
    >
      {children}
    </PreviewCard.Trigger>
  );
}
