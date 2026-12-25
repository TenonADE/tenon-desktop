import { useState, type ReactNode, type Ref } from "react";
import { useT } from "@/i18n";
import { useApp, type HostState } from "@/state/store";

export const cardClass = "rounded-lg border border-line p-3";
export const selectClass = "h-row min-w-0 rounded-md border border-line bg-raised px-1.5 text-meta";

/** 设置页里带小标题的一段。 */
export function SettingsGroup({ ref, title, description, action, children }: {
  ref?: Ref<HTMLElement>; title: string; description?: ReactNode; action?: ReactNode; children: ReactNode;
}) {
  return (
    <section ref={ref} aria-label={title} className="mt-6 border-t border-line pt-4 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-3 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h4 className="text-ui font-medium text-fg">{title}</h4>
          {description && <p className="mt-0.5 text-meta text-fg-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** 初次选第一台可用的电脑，不随当前任务变化。用户选定后即使断线，也不能把操作转给另一台。 */
export function useSettingComputer(feature?: "instructionSettings" | "contextRefresh") {
  const all = useApp((state) => state.hosts);
  const hosts = Object.values(all).filter((host) => !feature || host.features[feature]);
  const [picked, setPicked] = useState(hosts[0]?.id);
  // 选定的电脑已被移除时，回到还在的第一台。
  const host = picked === undefined || !all[picked] ? hosts[0] : hosts.find(({ id }) => id === picked);
  return { hosts, host, setPicked, online: host?.connection.status === "open" };
}

/** 每台电脑各存一份的设置，先选是哪一台。 */
export function ComputerSelect({ hosts, value, onChange }: { hosts: HostState[]; value: string; onChange(id: string): void }) {
  const t = useT();
  return (
    <label className="mb-4 flex items-center gap-2 text-meta">
      <span className="min-w-0 flex-1 text-fg-muted">{t("assist.computer")}</span>
      <select aria-label={t("assist.computer")} className={`${selectClass} max-w-56`} value={value} onChange={(event) => onChange(event.target.value)}>
        {hosts.map((item) => <option key={item.id} value={item.id}>{item.name}{item.connection.status !== "open" && ` · ${t("peer.state.offline")}`}</option>)}
      </select>
    </label>
  );
}
