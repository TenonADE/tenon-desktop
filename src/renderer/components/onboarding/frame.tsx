// 引导里一步的版式：标题和内容居中滚动，按钮固定在底部。
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";

/** 每一步都收到的参数。走过的步骤一直挂着，填的内容和进度不会丢，active 是正在显示的。 */
export interface StepProps {
  active: boolean;
  onBack(): void;
  onNext(): void;
}

/** 底部的按钮比卡片里的大一号。 */
export const footButton = "h-9 px-5";

export function StepFrame({ active, title, lead, width = "max-w-[968px]", action, busy, error, onBack, children }: {
  active: boolean; title: string; lead: string; width?: string;
  /** 右下角的主按钮。 */
  action: ReactNode;
  /** 主按钮正在处理，这时不能返回。 */
  busy?: boolean;
  /** 主按钮没做成的原因，写在它旁边。浮出的提示会挡住按钮。 */
  error?: string | undefined;
  /** 省略时没有“上一步”。 */
  onBack?(): void;
  children?: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (active) heading.current!.focus();
  }, [active]);
  const column = cn("mx-auto w-full px-6", width);
  return (
    <section aria-labelledby={id} className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      <div className="quiet-scroll min-h-0 flex-1">
        <div className={cn(column, "pt-7 pb-4")}>
          <h1 ref={heading} id={id} tabIndex={-1} className="text-center text-page outline-none">{title}</h1>
          <p className="mx-auto mt-2 mb-5 max-w-140 text-center text-body text-fg-muted">{lead}</p>
          {children}
        </div>
      </div>
      <footer className={cn(column, "flex h-18 shrink-0 items-center gap-4")}>
        {onBack && <Button variant="raised" className={footButton} disabled={busy} onClick={onBack}>{t("onboarding.back")}</Button>}
        <p role="alert" className="selectable line-clamp-2 min-w-0 flex-1 text-right text-meta wrap-anywhere text-status-error">{error}</p>
        {action}
      </footer>
    </section>
  );
}
