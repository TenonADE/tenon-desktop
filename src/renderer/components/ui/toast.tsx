import { Toast } from "@base-ui/react/toast";
import { XIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useApp } from "@/state/store";

/** 全局 toast 管理器，React 之外（例如请求失败的回调里）也能直接调用。 */
export const toastManager = Toast.createToastManager();

export function toastError(title: string, description?: string): void {
  toastManager.add({ title, description, type: "error" });
}

function ToastList() {
  const t = useT();
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      className="flex w-80 items-start gap-2 rounded-xl border border-transparent bg-popover p-3 shadow-2 transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 data-[type=error]:border-status-error"
    >
      <div className="min-w-0 flex-1">
        <Toast.Title className="text-ui font-medium" />
        <Toast.Description className="mt-0.5 text-meta break-words text-fg-muted" />
      </div>
      <Toast.Action className="shrink-0 self-center rounded-md px-2 py-1 text-meta font-medium text-link hover:bg-hover" />
      <Toast.Close className="rounded p-0.5 text-fg-subtle hover:bg-hover" aria-label={t("common.close")}>
        <XIcon className="size-icon" />
      </Toast.Close>
    </Toast.Root>
  ));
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
