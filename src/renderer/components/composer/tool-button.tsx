import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/** 输入框下面的一项：在哪做、用了多少。 */
export const stripClass = "glass flex h-button-sm min-w-0 items-center gap-1.5 rounded-full px-3 text-meta font-medium text-fg-body [&_svg]:size-icon [&_svg]:shrink-0";

/** 输入框的按钮：里层工具行的，和外面背景上的玻璃胶囊。 */
export function ToolButton({ strip = false, className, type = "button", ...props }: ComponentProps<"button"> & { strip?: boolean }) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-fg-muted outline-none transition-colors select-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none data-[popup-open]:bg-hover data-[popup-open]:text-fg [&_svg]:shrink-0",
        strip ? cn(stripClass, "hover:bg-raised data-[popup-open]:bg-raised") : "h-row rounded-full px-2 text-ui [&_svg]:size-icon-toolbar",
        className,
      )}
      {...props}
    />
  );
}
