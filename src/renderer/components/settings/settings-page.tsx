// 设置页：左侧两段导航（此客户端 / 后台服务 + 电脑选择器），右侧一级列表与二级详情。⌘, 打开，Esc 先退回一级列表，再退出设置页。
import {
  ArrowLeftIcon, ArrowsClockwiseIcon, DevicesIcon, FileTextIcon, HandshakeIcon, KeyboardIcon, PaletteIcon, RobotIcon, ShieldCheckIcon, SlidersHorizontalIcon,
  type Icon as IconType,
} from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { PageHeading, TopBar, pageColumn } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Toggle } from "@/components/ui/toggle";
import { useEscape } from "@/components/use-escape";
import { DesignerSettings } from "@/designer/designer-settings";
import { IconsPage } from "@/designer/icons-page";
import { DESIGN_SECTIONS } from "@/designer/nav";
import { StatesPage } from "@/designer/states/kit/states-page";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { loadAgentApproval, loadGlobalDelegationTools, setGlobalDelegationTools, setPage } from "@/state/actions";
import { useShell, type SettingsDetail, type SettingsSection } from "@/state/shell";
import { LOCAL_HOST, type HostState } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { AgentApprovalSettings } from "./agent-approval-settings";
import { AppearanceSettings } from "./appearance-settings";
import { BackgroundSetting } from "./background-setting";
import { ComputersPanel } from "./computers-panel";
import { ContextSetting } from "./context-setting";
import { ComputerSelect, OfflineBanner, SettingsGroup, useSettingComputer } from "./group";
import { InstructionSetting } from "./instruction-setting";
import { LanguageRow } from "./language-setting";
import { LogSetting } from "./log-setting";
import { AssistDetail, NamingSetting } from "./naming-setting";
import { PartnerDetail, PartnersSetting } from "./partners-setting";
import { RemoteAssistants } from "./remote-assistants";
import { RuntimeDetail, RuntimePanel } from "./runtime-panel";
import { UpdateSetting } from "./update-setting";

interface SectionItem {
  id: SettingsSection;
  icon: IconType;
  label: MessageKey;
}

const CLIENT_SECTIONS: SectionItem[] = [
  { id: "general", icon: SlidersHorizontalIcon, label: "pages.settings.general" },
  { id: "appearance", icon: PaletteIcon, label: "theme.title" },
  { id: "shortcuts", icon: KeyboardIcon, label: "pages.settings.shortcuts" },
  { id: "updates", icon: ArrowsClockwiseIcon, label: "pages.settings.updates" },
];

const LOCAL_SERVICE_SECTION: SectionItem = {
  id: "computers", icon: DevicesIcon, label: "pages.settings.computers",
};

const HOST_SECTIONS: SectionItem[] = [
  { id: "assistant", icon: RobotIcon, label: "settings.runtime" },
  { id: "partners", icon: HandshakeIcon, label: "pages.settings.partners" },
  { id: "delegation", icon: ShieldCheckIcon, label: "pages.settings.delegation" },
  { id: "logs", icon: FileTextIcon, label: "pages.settings.logs" },
];

const ALL_SECTIONS: SectionItem[] = [...(import.meta.env.VITE_DESIGN ? DESIGN_SECTIONS : []), ...CLIENT_SECTIONS, LOCAL_SERVICE_SECTION, ...HOST_SECTIONS];

const HOST_SCOPED = new Set<SettingsSection>(["assistant", "partners", "delegation", "logs"]);

function triggerKeyOf(detail: SettingsDetail): string {
  if (detail.section === "computers") return `computer:${detail.id}`;
  if (detail.kind === "runtime") return `runtime:${detail.runtimeId}`;
  if (detail.kind === "partner") return `partner:${detail.partnerId ?? "new"}`;
  return `assist:${detail.kind}`;
}

function Shortcuts() {
  const t = useT();
  const rows: [MessageKey, string][] = [
    ["app.newSession", shortcut("N")],
    ["palette.title", shortcut("K")],
    ["palette.toggleSidebar", shortcut("B")],
    ["history.back", shortcut("[")],
    ["history.forward", shortcut("]")],
    ["history.title", shortcut("⇧H")],
    ["overview.title", shortcut("⇧O")],
    ["panels.title", shortcut("\\")],
    ["app.settings", shortcut(",")],
    ["pages.shortcut.mode", "⇧Tab"],
  ];
  return (
    <SettingsGroup title={t("pages.settings.shortcuts")} note={t("pages.shortcutsNote")}>
      <ul aria-label={t("pages.settings.shortcuts")} className="flex flex-col">
        {rows.map(([label, keys]) => (
          <li key={label} className="flex min-h-[calc(var(--tn-size-row)+12px)] items-center gap-3 border-line-subtle py-2 text-ui not-first:border-t">
            <span className="min-w-0 flex-1 text-fg">{t(label)}</span>
            <Kbd className="shrink-0 text-meta">{keys}</Kbd>
          </li>
        ))}
      </ul>
    </SettingsGroup>
  );
}

function Delegation({ host }: { host: HostState }) {
  const t = useT();
  const { id, features: { agentApproval } } = host;
  const online = host.connection.status === "open";
  useEffect(() => {
    if (!online) return;
    void loadGlobalDelegationTools(id);
    if (agentApproval) void loadAgentApproval(id);
  }, [id, online, agentApproval]);
  return (
    <SettingsGroup title={t("settings.delegationGroup")}>
      <Toggle
        label={t("settings.delegationTools")}
        description={t("settings.delegationToolsDesc")}
        checked={host.globalDelegationTools}
        disabled={!online}
        onChange={(enabled) => void setGlobalDelegationTools(id, enabled)}
      />
      <AgentApprovalSettings host={host} disabled={!online} />
    </SettingsGroup>
  );
}

function NavButton({ item, active, onSelect }: { item: SectionItem; active: boolean; onSelect(id: SettingsSection): void }) {
  const t = useT();
  const Icon = item.icon;
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => onSelect(item.id)}
      className="flex h-row shrink-0 items-center gap-2 rounded-md px-2 text-left text-ui text-fg-body outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset aria-[current]:bg-selected aria-[current]:text-fg"
    >
      <Icon aria-hidden weight={active ? "fill" : "regular"} className={cn("size-icon shrink-0", active ? "text-link" : "text-fg-muted")} />
      <span className="truncate">{t(item.label)}</span>
    </button>
  );
}

/** 设置的左侧导航：分为“此客户端”与“后台服务”，多台电脑时在“后台服务”中嵌入电脑选择器。 */
export function SettingsNav() {
  const t = useT();
  const section = useShell((state) => state.settings);
  const { hosts, host, setPicked } = useSettingComputer();
  const select = (id: SettingsSection) => useShell.setState({ settings: id, settingsDetail: undefined });

  return (
    <div className="flex w-[calc(var(--side)-60px)] shrink-0 flex-col">
      <div className="drag flex h-12 shrink-0 items-center justify-end pr-2">
        <Button variant="ghost" className="no-drag h-8 rounded-full" onClick={() => setPage(undefined)}><ArrowLeftIcon />{t("pages.back")}</Button>
      </div>
      <h2 className="shrink-0 truncate px-3 pb-2 text-page">{t("settings.title")}</h2>
      <div role="group" aria-label={t("pages.settings.nav")} className="quiet-scroll flex min-h-0 flex-1 flex-col gap-1 px-1 pb-4">
        {import.meta.env.VITE_DESIGN && (
          <>
            {DESIGN_SECTIONS.map((item) => (
              <NavButton key={item.id} item={item} active={item.id === section} onSelect={select} />
            ))}
            <div role="separator" className="mx-2 my-2 h-px bg-line-subtle" />
          </>
        )}
        <div className="px-2 pt-2 pb-1 text-meta font-medium text-fg-subtle">{t("pages.settings.groupClient")}</div>
        {CLIENT_SECTIONS.map((item) => (
          <NavButton key={item.id} item={item} active={item.id === section} onSelect={select} />
        ))}
        <div role="separator" className="mx-2 my-2 h-px bg-line-subtle" />
        <div className="px-2 pt-1 pb-1 text-meta font-medium text-fg-subtle">{t("pages.settings.groupService")}</div>
        <NavButton item={LOCAL_SERVICE_SECTION} active={section === LOCAL_SERVICE_SECTION.id} onSelect={select} />
        <ComputerSelect hosts={hosts} value={host.id} onChange={setPicked} />
        {HOST_SECTIONS.map((item) => (
          <NavButton key={item.id} item={item} active={item.id === section} onSelect={select} />
        ))}
      </div>
    </div>
  );
}

/** Esc 行为：在二级详情页先退回一级列表，在一级页面才退出设置页。 */
export function escapeSettings(hasDetail: boolean): void {
  if (hasDetail) useShell.setState({ settingsDetail: undefined });
  else setPage(undefined);
}

export function SettingsPage() {
  const t = useT();
  const notifications = useShell((state) => state.notifications);
  const section = useShell((state) => state.settings);
  const detail = useShell((state) => state.settingsDetail);
  const { host } = useSettingComputer();
  const { instructionSettings, contextRefresh } = host.features;
  const online = host.connection.status === "open";
  const contentRef = useRef<HTMLDivElement>(null);
  const lastTrigger = useRef<string>(undefined);

  const selectedRuntime = detail?.section === "assistant" && detail.kind === "runtime"
    ? host.runtimes.find((item) => item.id === detail.runtimeId)
    : undefined;
  const selectedPartner = detail?.section === "partners" ? host.partners?.find(({ id }) => id === detail.partnerId) : undefined;
  // 详情的对象已经不在时退回一级列表。
  const missing = detail?.kind === "runtime" ? !selectedRuntime : detail?.kind === "partner" && !!detail.partnerId && !selectedPartner;
  const activeDetail = detail?.section === section && !missing ? detail : undefined;

  const openDetail = (next: SettingsDetail) => {
    lastTrigger.current = triggerKeyOf(next);
    useShell.setState({ settingsDetail: next });
  };
  const closeDetail = () => useShell.setState({ settingsDetail: undefined });

  // 二级详情页按 Esc 先退回一级列表，一级页面按 Esc 才退出设置页。
  useEscape(() => escapeSettings(!!activeDetail));

  // 从二级详情页退回一级列表时恢复焦点到原触发行。
  const prevDetail = useRef<SettingsDetail | undefined>(undefined);
  useEffect(() => {
    if (prevDetail.current && !activeDetail && lastTrigger.current) {
      const key = lastTrigger.current;
      lastTrigger.current = undefined;
      const button = contentRef.current?.querySelector<HTMLElement>(`[data-detail-trigger="${CSS.escape(key)}"]`);
      button?.focus();
    }
    prevDetail.current = activeDetail;
  }, [activeDetail]);

  const current = ALL_SECTIONS.find((item) => item.id === section) ?? ALL_SECTIONS[0]!;

  let body;
  if (import.meta.env.VITE_DESIGN && section === "designer") {
    body = <DesignerSettings />;
  } else if (import.meta.env.VITE_DESIGN && section === "states") {
    body = <StatesPage />;
  } else if (import.meta.env.VITE_DESIGN && section === "icons") {
    body = <IconsPage />;
  } else if (section === "general") {
    body = (
      <>
        <SettingsGroup title={t("settings.preferences")}>
          <LanguageRow />
          <Toggle
            label={t("notifications.enable")}
            description={t("notifications.desc")}
            checked={notifications}
            className="py-3"
            onChange={(enabled) => useShell.setState({ notifications: enabled })}
          />
        </SettingsGroup>
        <BackgroundSetting />
      </>
    );
  } else if (section === "appearance") {
    body = <AppearanceSettings />;
  } else if (section === "shortcuts") {
    body = <Shortcuts />;
  } else if (section === "updates") {
    body = <UpdateSetting />;
  } else if (section === "computers") {
    body = (
      <ComputersPanel
        detailId={activeDetail?.section === "computers" ? activeDetail.id : undefined}
        onOpenDetail={(id) => openDetail({ section: "computers", kind: "computer", id })}
        onCloseDetail={closeDetail}
      />
    );
  } else if (section === "assistant") {
    body = (
      <>
        {!online && <OfflineBanner name={host.name} />}
        {selectedRuntime ? (
          <RuntimeDetail key={`${host.id}/${selectedRuntime.id}`} host={host} runtime={selectedRuntime} onBack={closeDetail} />
        ) : activeDetail?.section === "assistant" && (activeDetail.kind === "naming" || activeDetail.kind === "suggestion") ? (
          <AssistDetail key={`${host.id}/${activeDetail.kind}`} host={host} kind={activeDetail.kind} onBack={closeDetail} />
        ) : (
          <>
            <RuntimePanel host={host} onOpen={(runtimeId) => openDetail({ section: "assistant", kind: "runtime", runtimeId })} />
            <RemoteAssistants key={host.id} host={host} />
            <NamingSetting host={host} onOpen={(kind) => openDetail({ section: "assistant", kind })} />
            {instructionSettings && <InstructionSetting host={host} />}
          </>
        )}
      </>
    );
  } else if (section === "partners") {
    body = (
      <>
        {!online && <OfflineBanner name={host.name} />}
        {activeDetail
          ? <PartnerDetail key={`${host.id}/${selectedPartner?.id}`} host={host} partner={selectedPartner} onBack={closeDetail} />
          : <PartnersSetting host={host} onOpen={(partnerId) => openDetail({ section: "partners", kind: "partner", partnerId })} />}
      </>
    );
  } else if (section === "delegation") {
    body = (
      <>
        {!online && <OfflineBanner name={host.name} />}
        <Delegation host={host} />
        {contextRefresh && <ContextSetting host={host} />}
      </>
    );
  } else {
    body = (
      <>
        {!online && host.id !== LOCAL_HOST && <OfflineBanner name={host.name} />}
        <LogSetting host={host} />
      </>
    );
  }

  return (
    <section aria-label={t("settings.title")} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar hostId={HOST_SCOPED.has(section) ? host.id : LOCAL_HOST} />
      <PageHeading title={t(current.label)} as="h3" width="max-w-[768px]" />
      <div ref={contentRef} key={`${section}:${activeDetail ? triggerKeyOf(activeDetail) : "list"}`} className="quiet-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className={cn(pageColumn, "max-w-[768px] pb-8")}>{body}</div>
      </div>
    </section>
  );
}
