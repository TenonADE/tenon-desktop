import type { ReactNode } from "react";

export const selectClass = "h-7 min-w-0 rounded-md border border-line bg-raised px-1.5 text-xs";

/** 设置页里带小标题的一段。 */
export function SettingsGroup({ title, description, action, children }: {
  title: string; description?: string; action?: ReactNode; children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-6 border-t border-line pt-4 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-3 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h4 className="text-[13px] font-medium text-fg">{title}</h4>
          {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
