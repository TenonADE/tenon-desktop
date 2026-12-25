import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function Pill({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full border border-line px-2 text-meta font-medium whitespace-nowrap text-fg-muted [&_svg]:size-icon-sm",
        className,
      )}
      {...props}
    />
  );
}
