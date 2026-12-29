import { Toast } from "@base-ui/react/toast";
import { CaretRightIcon, XIcon } from "@/components/ui/icons.gen";
import { useState, type ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useApp } from "@/state/store";

/** 全局 toast 管理器，React 之外（例如请求失败的回调里）也能直接调用。 */
export const toastManager = Toast.createToastManager();

export function toastError(title: string, description?: string, detail?: string): void {
  toastManager.add({ title, description, type: "error", ...(detail && { data: { detail } }) });
}

/** 默认收起的原始输出。 */
export function Details({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5">
      <button
        type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex items-center gap-1 rounded-sm text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        <CaretRightIcon aria-hidden className={cn("size-icon-sm shrink-0 transition-transform", open && "rotate-90")} />
        {t("common.details")}
      </button>
      {open && (
        <pre className="selectable mt-1 max-h-32 overflow-auto rounded bg-code-surface p-2 font-mono text-meta whitespace-pre-wrap text-fg-muted">
          {text}
        </pre>
      )}
    </div>
  );
}

function ToastList() {
  const t = useT();
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => {
    const detail = (toast.data as { detail?: string } | undefined)?.detail;
    return (
      <Toast.Root
        key={toast.id}
        toast={toast}
        className="flex w-80 items-start gap-2 rounded-xl border border-line-strong bg-popover p-3 shadow-popover transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 data-[type=error]:border-status-error"
      >
        <div className="min-w-0 flex-1">
          <Toast.Title className="text-ui font-medium" />
          <Toast.Description className="mt-0.5 text-meta break-words text-fg-muted" />
          {detail && <Details text={detail} />}
        </div>
        <Toast.Action className="shrink-0 self-center rounded-md px-2 py-1 text-meta font-medium text-link hover:bg-hover" />
        <Toast.Close className="rounded p-0.5 text-fg-subtle hover:bg-hover" aria-label={t("common.close")}>
          <XIcon className="size-icon" />
        </Toast.Close>
      </Toast.Root>
    );
  });
}

export function ToastProvider({ children }: { children: ReactNode }) {
  // 首页和对话的下半部分是输入区，提示放到上面，让开顶栏和它下面的连接状态。
  const writing = useApp((state) => !state.page);
  return (
    <Toast.Provider toastManager={toastManager} timeout={6000}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className={cn("fixed right-4 z-50 flex flex-col gap-2", writing ? "top-26" : "bottom-4")}>
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
