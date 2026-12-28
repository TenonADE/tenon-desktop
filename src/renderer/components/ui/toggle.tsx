import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** 说明在左、开关在右的一行。 */
export function Toggle({ icon, label, description, checked, disabled, className, onChange }: {
  icon?: ReactNode; label: string; description?: string; checked: boolean | undefined; disabled?: boolean; className?: string; onChange(checked: boolean): void;
}) {
  return (
    <label data-toggle className={cn("flex min-h-row items-center gap-3 border-line-subtle py-2 [[data-settings-row]+&]:border-t [[data-toggle]+&]:border-t", className)}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-ui">{label}</span>
        {description && <span className="block text-meta text-fg-muted">{description}</span>}
      </span>
      <input
        type="checkbox" aria-label={label} checked={checked ?? false}
        className="switch"
        disabled={disabled || checked === undefined} onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
