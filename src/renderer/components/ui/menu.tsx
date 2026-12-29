import { Menu as BaseMenu } from "@base-ui/react/menu";
import { CaretRightIcon, CheckIcon } from "@/components/ui/icons.gen";
import { useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";

type Anchor = { getBoundingClientRect(): DOMRect };

export const Menu = BaseMenu.Root;
export const MenuTrigger = BaseMenu.Trigger;
export const MenuRadioGroup = BaseMenu.RadioGroup;

/** 右键在点击的位置弹出，键盘和按钮打开的仍挨着按钮。 */
export function useContextMenu() {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>();
  return {
    open, anchor,
    onOpenChange: (next: boolean) => {
      // 关上时位置不变，免得消失的动画跳到别处。
      if (next) setAnchor(undefined);
      setOpen(next);
    },
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      // 键盘触发的右键菜单事件不带右键，也没按着 Control。
      const { clientX: x, clientY: y } = event;
      setAnchor(event.button === 2 || event.ctrlKey ? { getBoundingClientRect: () => new DOMRect(x, y) } : undefined);
      setOpen(true);
    },
  };
}

export function MenuPopup({ children, align = "start", side, anchor, finalFocus }: {
  children: ReactNode;
  /** 不挨着触发按钮时的位置，见 useContextMenu。 */
  anchor?: Anchor | undefined; align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right";
  /** 菜单关上后焦点去哪，省略时回到触发按钮。 */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
}) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner anchor={anchor} align={anchor ? "start" : align} side={side} sideOffset={4} className="z-50 outline-none">
        <BaseMenu.Popup finalFocus={finalFocus} className="max-h-(--available-height) min-w-44 origin-(--transform-origin) overflow-y-auto rounded-xl border border-line-strong bg-popover p-1 text-ui shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
          {children}
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

const itemClass =
  "flex h-button cursor-default items-center gap-2 rounded-md px-2 outline-none select-none data-[highlighted]:bg-hover";

export function MenuItem({ className, ...props }: ComponentProps<typeof BaseMenu.Item>) {
  return <BaseMenu.Item className={cn(itemClass, className as string)} {...props} />;
}

export function MenuRadioItem({ children, className, ...props }: ComponentProps<typeof BaseMenu.RadioItem>) {
  return (
    <BaseMenu.RadioItem className={cn(itemClass, "pr-7", className as string)} {...props}>
      <span className="flex size-icon items-center justify-center">
        <BaseMenu.RadioItemIndicator>
          <CheckIcon className="size-icon" />
        </BaseMenu.RadioItemIndicator>
      </span>
      {children}
    </BaseMenu.RadioItem>
  );
}

export function MenuCheckboxItem({ children, className, ...props }: ComponentProps<typeof BaseMenu.CheckboxItem>) {
  return (
    <BaseMenu.CheckboxItem className={cn(itemClass, "pr-7", className as string)} {...props}>
      <span className="flex size-icon items-center justify-center">
        <BaseMenu.CheckboxItemIndicator>
          <CheckIcon className="size-icon" />
        </BaseMenu.CheckboxItemIndicator>
      </span>
      {children}
    </BaseMenu.CheckboxItem>
  );
}

/** 菜单里再展开一层。 */
export function Submenu({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger className={cn(itemClass, "data-popup-open:bg-hover")}>
        {icon}{label}<CaretRightIcon aria-hidden className="ml-auto size-icon-sm text-fg-subtle" />
      </BaseMenu.SubmenuTrigger>
      <MenuPopup>{children}</MenuPopup>
    </BaseMenu.SubmenuRoot>
  );
}

export const MenuSeparator = () => <BaseMenu.Separator className="mx-2 my-1 h-px bg-line-subtle" />;

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1.5 pb-1 text-meta font-medium text-fg-subtle">{children}</div>;
}
