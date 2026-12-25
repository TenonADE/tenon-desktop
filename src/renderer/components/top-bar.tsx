import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useLeftOpen } from "@/state/shell";
import { ConnectionBanner } from "./connection-banner";

/** 主区顶栏，可以拖动窗口；左侧面板只剩图标栏时给左上角的按钮让位。连接状态接在它下面，整页要给出自己选的电脑。 */
export function TopBar({ hostId, children }: { hostId?: string; children: ReactNode }) {
  const open = useLeftOpen();
  return (
    <>
      <header className={cn("drag flex h-16 shrink-0 items-center gap-2 pr-3.5 transition-[padding] duration-slow", open ? "pl-5" : "pl-30")}>
        {children}
      </header>
      <ConnectionBanner hostId={hostId} />
    </>
  );
}
