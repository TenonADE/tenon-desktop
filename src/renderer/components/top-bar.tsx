import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/shortcuts";
import { useLeftOpen } from "@/state/layout";
import { useApp } from "@/state/store";
import { ConnectionBanner } from "./connection-banner";

/** 只剩图标栏时，整页和设置导航的返回按钮一起避开窗口按钮。 */
export const pageInset = isMac ? "pl-12" : "pl-6";

/** 主区顶栏，可以拖动窗口；左侧面板只剩图标栏时给左上角的按钮让位。整页要给出自己选的电脑，连接状态接在它下面；对话和首页自己放。 */
export function TopBar({ hostId, children }: { hostId?: string; children?: ReactNode }) {
  const open = useLeftOpen();
  const chat = useApp((state) => !state.page);
  return (
    <>
      <header className={cn("drag @container flex h-16 shrink-0 items-center gap-2 pr-3 transition-[padding] duration-slow", open ? "pl-5" : !chat ? pageInset : isMac ? "pl-38" : "pl-32")}>
        {children}
      </header>
      {hostId && <ConnectionBanner hostId={hostId} />}
    </>
  );
}

/** 整页的标题与正文共享横向留白，最大宽度由页面决定。 */
export const pageColumn = "mx-auto w-full min-w-0 px-6 @max-[560px]:px-4";

export function PageHeading({ title, as: Heading = "h2", width, children }: {
  title: ReactNode; as?: "h1" | "h2" | "h3"; width: string; children?: ReactNode;
}) {
  return (
    <div className={cn(pageColumn, width, "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 pt-2 pb-4")}>
      <Heading className="min-h-8 min-w-0 flex-1 basis-24 content-center wrap-anywhere text-page text-fg">{title}</Heading>
      {children && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 empty:hidden">{children}</div>}
    </div>
  );
}
