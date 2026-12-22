import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/shortcuts";
import { useShell } from "@/state/shell";
import { ConnectionBanner } from "./connection-banner";

/** 主区顶栏，可以拖动窗口；收起侧栏时给左上角的按钮让位。连接状态接在它下面。 */
export function TopBar({ children }: { children: ReactNode }) {
  const open = useShell((state) => state.open);
  return (
    <>
      <header
        className={cn("drag flex h-13 shrink-0 items-center gap-2 pr-3 transition-[padding] duration-slow", open ? "pl-5" : isMac ? "pl-41" : "pl-23")}
      >
        {children}
      </header>
      <ConnectionBanner />
    </>
  );
}
