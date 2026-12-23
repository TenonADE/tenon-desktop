import { useState, type ReactNode } from "react";
import { useT } from "@/i18n";
import { composerHost, hostName, useApp, type HostState } from "@/state/store";

export const selectClass = "h-7 min-w-0 rounded-md border border-line bg-raised px-1.5 text-xs";

/** 设置页里带小标题的一段。 */
export function SettingsGroup({ title, description, action, children }: {
  title: string; description?: string; action?: ReactNode; children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-6 border-t border-line pt-4 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-3 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h4 className="text-[13px] font-medium text-fg">{title}</h4>
          {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** 初次选择可用的电脑。用户选定后即使断线，也不能把操作转给另一台。 */
export function useSettingComputer(feature?: "instructionSettings" | "contextRefresh") {
  const all = useApp((state) => state.hosts);
  const hosts = Object.values(all).filter((host) => !feature || host.features[feature]);
  const [picked, setPicked] = useState(() => {
    const current = composerHost(useApp.getState());
    return hosts.includes(current) ? current.id : hosts[0]?.id;
  });
  // 选定的电脑已被移除时，回到还在的第一台。
  const host = picked === undefined || !all[picked] ? hosts[0] : hosts.find(({ id }) => id === picked);
  return { hosts, host, setPicked, online: host?.connection.status === "open" };
}

/** 每台电脑各存一份的设置，先选是哪一台。 */
export function ComputerSelect({ hosts, value, onChange }: { hosts: HostState[]; value: string; onChange(id: string): void }) {
  const t = useT();
  return (
    <label className="mb-4 flex items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 text-fg-muted">{t("assist.computer")}</span>
      <select aria-label={t("assist.computer")} className={`${selectClass} max-w-56`} value={value} onChange={(event) => onChange(event.target.value)}>
        {hosts.map((item) => <option key={item.id} value={item.id}>{hostName(item)}{item.connection.status !== "open" && ` · ${t("peer.state.offline")}`}</option>)}
      </select>
    </label>
  );
}
