import type { ReactNode } from "react";

/** 面板显示不了内容时，说明原因和能做什么。 */
export function PanelNote({ title, detail, icon, children }: { title: string; detail?: string; icon?: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex max-w-80 flex-col items-center gap-1.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-fg">{icon}{title}</p>
        {detail && <p className="selectable text-xs wrap-break-word text-fg-muted">{detail}</p>}
      </div>
      {children && <div className="flex gap-2">{children}</div>}
    </div>
  );
}
