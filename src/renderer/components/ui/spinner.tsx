import { cn } from "@/lib/cn";
import { useT } from "@/i18n";

export function Spinner({ className }: { className?: string }) {
  const t = useT();
  return (
    <span
      role="status"
      aria-label={t("common.loading")}
      className={cn("inline-block size-icon-sm shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent", className)}
    />
  );
}
