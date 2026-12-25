import { useState, type ReactNode, type Ref } from "react";
import { selectClass } from "@/components/ui/field";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useShell } from "@/state/shell";
import { LOCAL_HOST, useApp, type HostState } from "@/state/store";

/** 白卡片里再分的一块。 */
export const cardClass = "rounded-md bg-sunken p-3";

/** 设置页里带小标题的一张卡片。 */
export function SettingsGroup({ ref, title, description, action, children }: {
  ref?: Ref<HTMLElement>; title: string; description?: ReactNode; action?: ReactNode; children?: ReactNode;
}) {
  return (
    <section ref={ref} aria-label={title} className="mb-3.5 rounded-lg bg-raised px-4 pt-1.5 pb-3">
      <div className={cn("flex min-h-7.5 items-center gap-4", action && "mb-1.5")}>
        <h4 className="min-w-0 flex-1 text-meta font-semibold text-link">{title}</h4>
        {action}
      </div>
      {description && <p className="mb-2 text-meta text-fg-muted">{description}</p>}
      <div>{children}</div>
    </section>
  );
}

/** 卡片里的一行：名称在左，选项在右。 */
export function SettingsRow({ label, hint, className, children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-h-[calc(var(--tn-size-row)+12px)] items-center gap-3 border-line-subtle py-1.5 text-ui not-first:border-t", className)}>
      <div className="min-w-0 flex-1">
        {label}
        {hint && <p className="text-meta text-fg-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** 初次选本机，从 Domo 设置过来时选它所在的那台。用户选定后即使断线，也不能把操作转给另一台。 */
export function useSettingComputer() {
  const all = useApp((state) => state.hosts);
  const [picked, setPicked] = useState(() => useShell.getState().tidyHost ?? LOCAL_HOST);
  // 选定的电脑已被移除时，回到本机。
  return { hosts: Object.values(all), host: all[picked] ?? all.local, setPicked };
}

/** 每台电脑各存一份的设置，先选是哪一台。整页共用一个，只有一台时不显示。 */
export function ComputerSelect({ hosts, value, onChange }: { hosts: HostState[]; value: string; onChange(id: string): void }) {
  const t = useT();
  if (hosts.length < 2) return null;
  return (
    <label className="mb-3.5 flex items-center gap-3 rounded-lg bg-raised px-4 py-3 text-ui">
      <span className="min-w-0 flex-1">{t("assist.computer")}</span>
      <select aria-label={t("assist.computer")} className={`${selectClass} max-w-56`} value={value} onChange={(event) => onChange(event.target.value)}>
        {hosts.map((item) => <option key={item.id} value={item.id}>{item.name}{item.connection.status !== "open" && ` · ${t("peer.state.offline")}`}</option>)}
      </select>
    </label>
  );
}
