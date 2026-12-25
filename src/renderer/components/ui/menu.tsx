import { Menu as BaseMenu } from "@base-ui/react/menu";
import { CaretRightIcon, CheckIcon } from "@phosphor-icons/react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export const Menu = BaseMenu.Root;
export const MenuTrigger = BaseMenu.Trigger;
export const MenuRadioGroup = BaseMenu.RadioGroup;

export function MenuPopup({ children, align = "start", side, finalFocus }: {
  children: ReactNode; align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right";
  /** 菜单关上后焦点去哪，省略时回到触发按钮。 */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
}) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner align={align} side={side} sideOffset={4} className="z-50 outline-none">
        <BaseMenu.Popup finalFocus={finalFocus} className="max-h-(--available-height) min-w-44 origin-(--transform-origin) overflow-y-auto rounded-xl bg-popover p-1 text-ui shadow-2 outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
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
