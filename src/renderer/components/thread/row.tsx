import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n";

/** 步骤之外的一行说明：左边一个小图标，右边一句话，下面可选一段弱化的正文。 */
export function InfoRow({ icon, title, children, className }: {
  icon: ReactNode; title: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("text-ui text-fg-muted", className)}>
      <div className="flex min-h-row min-w-0 items-center gap-2">
        <IconChip>{icon}</IconChip>
        {typeof title === "string" ? <span className="min-w-0 truncate" title={title}>{title}</span> : title}
      </div>
      {children && <div className="selectable ml-7 pb-1 text-ui whitespace-pre-wrap text-fg-subtle">{children}</div>}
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
        "grid size-5 shrink-0 place-items-center [&_svg]:size-icon",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** 等你处理的提醒点。 */
export function WaitDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-status-waiting-dot", className)} />;
}

/** 直接放在背景上的一句话：日期、换助手和换电脑，居中的玻璃胶囊。 */
export function WallNote({ icon, children }: { icon?: ReactNode; children: string }) {
  return (
    <div className="glass mx-auto flex h-button-sm w-fit max-w-full items-center gap-1.5 rounded-full px-3 text-meta font-medium text-fg-muted [&_svg]:size-icon [&_svg]:shrink-0">
      {icon}<span className="min-w-0 truncate" title={children}>{children}</span>
    </div>
  );
}

/** 卡片里的分界：一条细线，中间一句话。 */
export function Divider({ icon, children }: { icon: ReactNode; children: string }) {
  return (
    <div className="flex h-row items-center gap-3 text-meta text-fg-subtle before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line [&_svg]:size-icon [&_svg]:shrink-0">
      {icon}
      <span className="-ml-1.5 min-w-0 truncate" title={children}>{children}</span>
    </div>
  );
}

/** 待处理的内容固定在输入框上方，消息流里对应的位置只留一行。 */
export function WaitingRow() {
  const t = useT();
  return (
    <div className="flex h-row items-center gap-2 text-ui font-semibold text-status-waiting">
      <span className="grid size-5 shrink-0 place-items-center"><WaitDot /></span>
      {t("steps.waiting")}
    </div>
  );
}

/** 回复卡片里再套的一块。 */
export const cardClass = "rounded-md bg-code-surface text-ui text-fg-body";
