import { ArrowLeftIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useEffect, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useShell } from "@/state/shell";
import { useApp, type HostState } from "@/state/store";

/** 设置页里带外置分组标题的一张卡片。 */
export function SettingsGroup({
  ref,
  title,
  description,
  note,
  action,
  flush = false,
  bodyClassName,
  children,
}: {
  ref?: Ref<HTMLElement>;
  title?: string;
  description?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  /** true 时卡片内部不加默认内边距，便于整行悬停与钻入。 */
  flush?: boolean;
  bodyClassName?: string;
  children?: ReactNode;
}) {
  return (
    <section ref={ref} aria-label={title} className="mb-6 last:mb-0">
      {(title || action) && (
        <div className="mb-2 flex min-h-6 items-center gap-3 px-1">
          {title && <h4 className="min-w-0 flex-1 text-meta font-medium text-fg-muted">{title}</h4>}
          {action}
        </div>
      )}
      {description && <p className="mb-2 px-1 text-meta text-fg-muted">{description}</p>}
      {children !== null && children !== undefined && (
        <div className={cn("overflow-hidden rounded-lg bg-raised shadow-card", !flush && "px-4 py-1", bodyClassName)}>
          {children}
        </div>
      )}
      {note && <p className="mt-2 px-1 text-meta text-fg-subtle">{note}</p>}
    </section>
  );
}

/** 卡片里的一行：名称在左，控件在右。 */
export function SettingsRow({ label, hint, className, children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div data-settings-row className={cn("flex min-h-[calc(var(--tn-size-row)+12px)] items-center gap-3 border-line-subtle py-3 text-ui not-first:border-t", className)}>
      <div className="min-w-0 flex-1">
        <div className="text-fg">{label}</div>
        {hint && <p className="text-meta text-fg-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** 卡片里可点击钻入二级页的一行：左图标 + 双行主副文 + 右状态/摘要 + 右箭头。 */
export function SettingsNavRow({
  icon,
  title,
  subtitle,
  value,
  muted,
  triggerKey,
  ariaLabel,
  className,
  onClick,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  muted?: boolean;
  triggerKey?: string;
  ariaLabel?: string;
  className?: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      data-detail-trigger={triggerKey}
      onClick={onClick}
      className={cn(
        "flex min-h-row-tall w-full items-center gap-3 border-line-subtle px-4 py-3 text-left transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset",
        className,
      )}
    >
      {icon && <span className={cn("flex shrink-0 items-center justify-center", muted && "opacity-55")}>{icon}</span>}
      <span className={cn("min-w-0 flex-1", muted && "opacity-65")}>
        <span className="flex min-w-0 items-center gap-2 text-ui font-semibold text-fg">{title}</span>
        {subtitle && <span className="block truncate text-meta text-fg-muted">{subtitle}</span>}
      </span>
      {value && <span className="flex shrink-0 items-center gap-2">{value}</span>}
      <CaretRightIcon aria-hidden className="size-icon shrink-0 text-fg-subtle" />
    </button>
  );
}

/** 二级详情页顶部的返回头。 */
export function SettingsDetailHeader({ backLabel, onBack, action }: { backLabel: string; onBack(): void; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
        <ArrowLeftIcon />{backLabel}
      </Button>
      {action}
    </div>
  );
}

/** 选中的电脑离线时的顶部提示。 */
export function OfflineBanner({ name }: { name: string }) {
  const t = useT();
  return (
    <p role="status" className="mb-4 rounded-lg bg-status-waiting-surface px-4 py-3 text-meta text-status-waiting">
      {t("settings.hostOffline", { name })}
    </p>
  );
}

/** 初次选本机，从 Domo 设置过来时主动切到对应 tidyHost。用户选定后即使断线，也不能把操作转给另一台。 */
export function useSettingComputer() {
  const all = useApp((state) => state.hosts);
  const settingsHost = useShell((state) => state.settingsHost);
  const tidyHost = useShell((state) => state.tidyHost);
  const picked = tidyHost ?? settingsHost;

  useEffect(() => {
    if (tidyHost && tidyHost !== settingsHost) {
      useShell.setState({ settingsHost: tidyHost, settingsDetail: undefined });
    }
  }, [tidyHost, settingsHost]);

  const setPicked = (id: string) => useShell.setState({ settingsHost: id, settingsDetail: undefined, tidyHost: undefined });
  // 选定的电脑已被移除时，回到本机。
  return { hosts: Object.values(all), host: all[picked] ?? all.local, setPicked };
}

/** 侧栏“后台服务”内的电脑选择器。只有一台电脑时不显示，允许选中离线电脑。 */
export function ComputerSelect({ hosts, value, label, className, onChange }: {
  hosts: HostState[]; value: string; label?: string; className?: string; onChange(id: string): void;
}) {
  const t = useT();
  if (hosts.length < 2) return null;
  const current = hosts.find((item) => item.id === value) ?? hosts[0]!;
  return (
    <div className={cn("px-1 py-2", className)}>
      <Select
        label={label ?? t("assist.computer")}
        value={current.id}
        align="start"
        className="w-full"
        onChange={onChange}
        trigger={
          <>
            <HostIcon hostId={current.id} />
            <span className="min-w-0 flex-1 truncate">{current.name}</span>
            <LocalMark hostId={current.id} />
            {current.connection.status !== "open" && <span className="shrink-0 text-meta text-fg-subtle">{t("peer.state.offline")}</span>}
          </>
        }
        options={hosts.map((item) => ({
          value: item.id,
          label: item.connection.status !== "open" ? `${item.name} · ${t("peer.state.offline")}` : item.name,
          render: (
            <>
              <HostIcon hostId={item.id} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <LocalMark hostId={item.id} />
              {item.connection.status !== "open" && <span className="ml-auto shrink-0 text-meta text-fg-subtle">{t("peer.state.offline")}</span>}
            </>
          ),
        }))}
      />
    </div>
  );
}
