import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/shortcuts";
import { useLeftOpen } from "@/state/layout";
import { ConnectionBanner } from "./connection-banner";

/** 主区顶栏，可以拖动窗口；左侧面板只剩图标栏时给左上角的按钮让位。整页要给出自己选的电脑，连接状态接在它下面；对话和首页自己放。 */
export function TopBar({ hostId, children }: { hostId?: string; children: ReactNode }) {
  const open = useLeftOpen();
  return (
    <>
      <header className={cn("drag @container flex h-16 shrink-0 items-center gap-2 pr-3.5 transition-[padding] duration-slow", open ? "pl-5" : isMac ? "pl-36" : "pl-30")}>
        {children}
      </header>
      {hostId && <ConnectionBanner hostId={hostId} />}
    </>
  );
}
