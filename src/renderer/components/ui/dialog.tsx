import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { XIcon } from "@/components/ui/icons.gen";
import { useLayoutEffect, type ComponentProps, type ReactNode, type RefObject } from "react";
import { previews } from "@/lib/preview-pool";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { useT } from "@/i18n";

export const Dialog = BaseDialog.Root;
export const DialogTrigger = BaseDialog.Trigger;
export const DialogClose = BaseDialog.Close;

// 放在 Portal 内，只有遮罩实际挂载时才暂停底下的卡片。
export function DialogBackdrop({ className }: { className?: string }) {
  useLayoutEffect(() => previews.pause(), []);
  return <BaseDialog.Backdrop className={cn("fixed inset-0 z-40 bg-backdrop transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0", className)} />;
}

export function DialogPopup({ title, description, leading, children, className, initialFocus, finalFocus }: {
  initialFocus?: RefObject<HTMLElement | null>;
  /** 关上后焦点去哪，省略时回到打开前的位置。 */
  finalFocus?: ComponentProps<typeof BaseDialog.Popup>["finalFocus"];
  title: ReactNode; description?: ReactNode; leading?: ReactNode; children?: ReactNode; className?: string;
}) {
  const t = useT();
  return (
    <BaseDialog.Portal>
      <DialogBackdrop />
      <BaseDialog.Popup initialFocus={initialFocus} finalFocus={finalFocus} className={cn("fixed top-1/2 left-1/2 z-50 w-[min(480px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-popover px-5 pt-4.5 pb-4 shadow-dialog outline-none transition-[opacity,transform] data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0", className)}>
        <div className="mb-3 flex shrink-0 items-start gap-2">
          {leading}
          <div className="min-w-0 flex-1">
            <BaseDialog.Title className={cn("text-title font-semibold", leading && "flex min-h-6 items-center")}>{title}</BaseDialog.Title>
            {description && <BaseDialog.Description className="mt-1 text-fg-muted">{description}</BaseDialog.Description>}
          </div>
          <BaseDialog.Close render={<Button variant="ghost" size="icon-sm" aria-label={t("common.close")} />}>
            <XIcon />
          </BaseDialog.Close>
        </div>
        {children}
      </BaseDialog.Popup>
    </BaseDialog.Portal>
  );
}
