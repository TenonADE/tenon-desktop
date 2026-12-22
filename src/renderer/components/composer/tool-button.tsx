import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/** 输入框里的按钮：里层工具行高 28，外层下沿高 24。 */
export function ToolButton({ strip = false, className, type = "button", ...props }: ComponentProps<"button"> & { strip?: boolean }) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-fg-muted outline-none transition-colors select-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none data-[popup-open]:bg-hover data-[popup-open]:text-fg [&_svg]:shrink-0",
        strip ? "h-6 rounded-md px-1.5 text-xs [&_svg]:size-3.5" : "h-7 rounded-lg px-2 text-[13px] [&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}
