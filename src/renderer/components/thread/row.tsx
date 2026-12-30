import { Collapsible } from "@base-ui/react/collapsible";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n";

/** 步骤之外的一行说明：左边一个小图标，右边一句话，下面可选一段弱化的正文。 */
export function InfoRow({ icon, title, children, className, onOpen }: {
  icon: ReactNode; title: ReactNode; children?: ReactNode; className?: string; onOpen?: () => void;
}) {
  const heading = <>
    <IconChip>{icon}</IconChip>
    {typeof title === "string" ? <span className="min-w-0 truncate" title={title}>{title}</span> : title}
  </>;
  return (
    <div className={cn("text-ui text-fg-muted", className)}>
      {onOpen ? (
        <button type="button" onClick={onOpen} className={cn(openRowClass, "hover:text-fg")}>
          {heading}<CaretRightIcon aria-hidden className="ml-auto size-icon-sm shrink-0" />
        </button>
      ) : <div className="flex min-h-row min-w-0 items-center gap-2">{heading}</div>}
      {children && <div className="selectable ml-after-chip pb-1 text-ui whitespace-pre-wrap text-fg-subtle">{children}</div>}
    </div>
  );
}

/** 能展开的一行：底色比文字左右各宽 8，放进 Fold 时给它加 foldRowsClass 才不会裁掉。 */
export const openRowClass =
  "group -mx-2 flex min-h-row w-[calc(100%+16px)] min-w-0 items-center gap-2 rounded-md px-2 text-left outline-none enabled:hover:bg-hover has-[button:enabled]:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus";
export const foldRowsClass = "-mx-2 px-2";

/** 跟在文字后面的展开箭头，悬停、键盘聚焦或已展开时才出现。放在带 openRowClass 的一行里。 */
export const OpenCaret = () => (
  <CaretRightIcon aria-hidden className="size-icon-sm shrink-0 text-fg-subtle opacity-0 transition-[transform,opacity] group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100 group-data-[panel-open]:rotate-90 group-data-[panel-open]:opacity-100" />
);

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
        "grid size-chip shrink-0 place-items-center [&_svg]:size-icon",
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

/** 直接放在背景上的一句话：日期和换电脑，居中的胶囊。 */
export function WallNote({ icon, children }: { icon?: ReactNode; children: string }) {
  return (
    <div className="bg-card shadow-card mx-auto flex h-button-sm w-fit max-w-full items-center gap-1.5 rounded-full px-3 text-meta font-medium text-fg-muted [&_svg]:size-icon [&_svg]:shrink-0">
      {icon}<span className="min-w-0 truncate" title={children}>{children}</span>
    </div>
  );
}

/** 待处理的内容固定在输入框上方，消息流里对应的位置只留一行。 */
export function WaitingRow({ question = false }: { question?: boolean }) {
  const t = useT();
  return (
    <div className="flex h-row items-center gap-2 text-ui font-semibold text-status-waiting">
      <span className="grid size-chip shrink-0 place-items-center"><WaitDot /></span>
      {t(question ? "steps.waitingAnswer" : "steps.waiting")}
    </div>
  );
}

/*
 * 对话里的底只有三档，圆角逐层小一级：
 * 卡片（回复、待处理）lg，左右 16，文字行上下 12、自带底色的块上下 16；
 * 子卡（cardClass）md，四边 12；气泡和文件用 lg，边距同样是 12，上下 8；
 * 内容块（blockClass）md，左右 12、上下 8，放在子卡里时 sm。
 */
/** 回复卡片里再套的一块，边距用 p-3。 */
export const cardClass = "tn-sub rounded-md bg-code-surface text-ui text-fg-body";
/** 命令、出错原因、遗留问题这类有底色的内容。 */
export const blockClass = "rounded-md px-3 py-2 in-[.tn-sub]:rounded-sm";
