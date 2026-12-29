import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export const Popover = BasePopover.Root;
export const PopoverTrigger = BasePopover.Trigger;

/** 从按钮处长出来的弹层，位置不够时自动翻到另一边。 */
export function PopoverPopup({ side = "top", align = "start", anchor, collisionPadding = 8, className, ...props }: ComponentProps<typeof BasePopover.Popup>
  & Pick<ComponentProps<typeof BasePopover.Positioner>, "side" | "align" | "anchor" | "collisionPadding">) {
  return (
    <BasePopover.Portal>
      <BasePopover.Positioner side={side} align={align} anchor={anchor} sideOffset={6} collisionPadding={collisionPadding} className="z-50 outline-none">
        <BasePopover.Popup
          // 不挡住全局快捷键。
          aria-modal={false}
          className={cn("max-h-(--available-height) max-w-(--available-width) origin-(--transform-origin) rounded-xl border border-line-strong bg-popover text-ui text-fg-body shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0", className as string)}
          {...props}
        />
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}
