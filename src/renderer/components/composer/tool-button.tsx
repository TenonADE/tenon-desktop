import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/** 托盘下沿的一项：在哪做、用了多少。 */
export const stripClass = "flex h-button-sm min-w-0 items-center gap-1.5 rounded-full px-2 text-meta font-medium text-fg-body [&_svg]:size-icon [&_svg]:shrink-0";

/** 输入框的按钮：输入框里的工具行，和托盘下沿的。 */
export function ToolButton({ strip = false, className, type = "button", ...props }: ComponentProps<"button"> & { strip?: boolean }) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-fg-muted outline-none transition-colors select-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none data-[popup-open]:bg-hover data-[popup-open]:text-fg [&_svg]:shrink-0",
        strip ? stripClass : "h-row rounded-full px-2 text-ui [&_svg]:size-icon-toolbar",
        className,
      )}
      {...props}
    />
  );
}
