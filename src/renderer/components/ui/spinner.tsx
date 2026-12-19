import { cn } from "@/lib/cn";

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="加载中"
      className={cn("inline-block size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent", className)}
    />
  );
}
