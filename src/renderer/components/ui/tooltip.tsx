import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";

export const TooltipProvider = BaseTooltip.Provider;

/** 给单个元素加悬停提示，可附快捷键；children 必须是能接收 ref 和事件的元素。 */
export function Tooltip({
  content,
  side = "top",
  shortcut,
  children,
}: {
  content: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  shortcut?: string;
  children: ReactElement;
}) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6}>
          <BaseTooltip.Popup className="max-w-72 rounded-md bg-tooltip px-2 py-1 text-meta text-fg-tooltip shadow-md transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
            {content}
            {shortcut && <kbd className="ml-2 font-sans opacity-60">{shortcut}</kbd>}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
