import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n";

/** 步骤之外的一行说明：左边一个小图标，右边一句话，下面可选一段弱化的正文。 */
export function InfoRow({ icon, title, children, className }: {
  icon: ReactNode; title: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("text-[13px] leading-[1.4] text-fg-muted", className)}>
      <div className="flex min-h-7.5 min-w-0 items-center gap-2">
        <IconChip>{icon}</IconChip>
        {typeof title === "string" ? <span className="min-w-0 truncate" title={title}>{title}</span> : title}
      </div>
      {children && <div className="selectable ml-7.5 pb-1 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-fg-subtle">{children}</div>}
    </div>
  );
}

/**
 * 点一下展开的一行。label 有值表示行里另有可点的文件名：按钮里不能再放链接，
 * 所以把按钮铺满整行，文件名盖在它上面，点其他位置仍是展开。
 */
export function RowTrigger({ label, open, title, className, children }: {
  label: string | undefined; open: boolean; title?: string | undefined; className: string; children: ReactNode;
}) {
  if (label === undefined) return <Collapsible.Trigger title={title} className={className}>{children}</Collapsible.Trigger>;
  return (
    <div data-panel-open={open ? "" : undefined} className={cn("relative", className)}>
      <Collapsible.Trigger aria-label={label} title={title} className="absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus" />
      {children}
    </div>
  );
}

export function IconChip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5.5 shrink-0 place-items-center rounded-sm bg-raised shadow-[0_0_0_0.5px_var(--tn-border-strong)] [&_svg]:size-[13px]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** 等你处理的提醒点。 */
export function WaitDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-status-waiting-dot ring-3 ring-status-waiting-surface", className)} />;
}

/** 换助手、换电脑这类分界：一条细线，中间一句话。 */
export function Divider({ icon, children }: { icon: ReactNode; children: string }) {
  return (
    <div className="flex h-7.5 items-center gap-3 text-xs text-fg-subtle before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line [&_svg]:size-[13px] [&_svg]:shrink-0">
      {icon}
      <span className="-ml-1.5 min-w-0 truncate" title={children}>{children}</span>
    </div>
  );
}

/** 待处理的内容固定在输入框上方，消息流里对应的位置只留一行。 */
export function WaitingRow() {
  const t = useT();
  return (
    <div className="flex h-7.5 items-center gap-2 text-[13px] text-status-waiting">
      <span className="grid size-5.5 shrink-0 place-items-center"><WaitDot /></span>
      {t("steps.waiting")}
    </div>
  );
}

export const cardClass = "rounded-lg border border-line bg-sunken text-[13px] leading-[1.45] text-fg-body";
