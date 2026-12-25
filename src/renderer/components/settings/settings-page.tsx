// 设置页：左侧分类，右侧内容。⌘, 打开，Esc 或返回回到刚才的任务或首页。
import { ArrowLeftIcon, ArrowsClockwiseIcon, DevicesIcon, SlidersHorizontalIcon, KeyboardIcon, PaletteIcon, RobotIcon, ShieldCheckIcon, type Icon as IconType } from "@phosphor-icons/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Toggle } from "@/components/ui/toggle";
import { TopBar } from "@/components/top-bar";
import { useEscape } from "@/components/use-escape";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { loadAgentApproval, loadGlobalDelegationTools, setGlobalDelegationTools, setPage } from "@/state/actions";
import { useShell, type SettingsSection } from "@/state/shell";
import { LOCAL_HOST, type HostState } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { AgentApprovalSettings } from "./agent-approval-settings";
import { AppearanceSettings } from "./appearance-settings";
import { BackgroundSetting } from "./background-setting";
import { ContextSetting } from "./context-setting";
import { ComputersPanel } from "./computers-panel";
import { ComputerSelect, SettingsGroup, useSettingComputer } from "./group";
import { InstructionSetting } from "./instruction-setting";
import { LanguageSetting } from "./language-setting";
import { LogSetting } from "./log-setting";
import { NamingSetting } from "./naming-setting";
import { UpdateSetting } from "./update-setting";
import { RuntimePanel } from "./runtime-panel";

const SECTIONS: { id: SettingsSection; icon: IconType; label: MessageKey }[] = [
  { id: "general", icon: SlidersHorizontalIcon, label: "pages.settings.general" },
  { id: "appearance", icon: PaletteIcon, label: "theme.title" },
  { id: "assistant", icon: RobotIcon, label: "settings.runtime" },
  { id: "computers", icon: DevicesIcon, label: "pages.settings.computers" },
  { id: "delegation", icon: ShieldCheckIcon, label: "pages.settings.delegation" },
  { id: "updates", icon: ArrowsClockwiseIcon, label: "pages.settings.updates" },
  { id: "shortcuts", icon: KeyboardIcon, label: "pages.settings.shortcuts" },
];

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
    <SettingsGroup title={t("pages.settings.shortcuts")} description={t("pages.shortcutsNote")}>
      <ul aria-label={t("pages.settings.shortcuts")} className="flex flex-col">
        {rows.map(([label, keys]) => (
          <li key={label} className="flex min-h-[calc(var(--tn-size-row)+12px)] items-center gap-3 border-line-subtle text-ui not-first:border-t">
            <span className="min-w-0 flex-1">{t(label)}</span>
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
        onChange={(enabled) => void setGlobalDelegationTools(id, enabled)}
      />
      <AgentApprovalSettings host={host} />
    </SettingsGroup>
  );
}

/** 设置的分类，占左侧面板里侧栏的位置。 */
export function SettingsNav() {
  const t = useT();
  const section = useShell((state) => state.settings);
  return (
    <div className="flex w-[calc(var(--side)-60px)] shrink-0 flex-col">
      <div className="drag flex h-12 shrink-0 items-center justify-end pr-2.5">
        <Button variant="ghost" className="no-drag h-8 rounded-full" onClick={() => setPage(undefined)}><ArrowLeftIcon />{t("pages.back")}</Button>
      </div>
      <h2 className="shrink-0 truncate px-3 pb-2 text-page">{t("settings.title")}</h2>
      <div role="group" aria-label={t("pages.settings.nav")} className="quiet-scroll flex min-h-0 flex-1 flex-col gap-px px-1">
        {SECTIONS.map(({ id, icon: Icon, label }) => (
          <button
            key={id} type="button" aria-current={id === section ? "page" : undefined} onClick={() => useShell.setState({ settings: id })}
            className="flex h-row shrink-0 items-center gap-2 rounded-md px-2 text-left text-ui text-fg-body outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset aria-[current]:bg-selected aria-[current]:text-fg"
          >
            <Icon aria-hidden weight={id === section ? "fill" : "regular"} className={cn("size-icon shrink-0", id === section ? "text-link" : "text-fg-muted")} /><span className="truncate">{t(label)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const t = useT();
  const notifications = useShell((state) => state.notifications);
  const { hosts, host, setPicked } = useSettingComputer();
  const { instructionSettings, contextRefresh } = host.features;
  const section = useShell((state) => state.settings);
  useEscape(() => setPage(undefined));
  const current = SECTIONS.find((item) => item.id === section)!;

  const body = section === "general" ? <><LanguageSetting />
    <SettingsGroup title={t("notifications.title")}>
      <Toggle label={t("notifications.enable")} description={t("notifications.desc")} checked={notifications} onChange={(enabled) => useShell.setState({ notifications: enabled })} />
    </SettingsGroup>
    <BackgroundSetting /></>
    : section === "appearance" ? <AppearanceSettings />
      : section === "computers" ? <ComputersPanel />
        : section === "updates" ? <><UpdateSetting /><LogSetting /></>
          : section === "shortcuts" ? <Shortcuts />
            : (
              <>
                <ComputerSelect hosts={hosts} value={host.id} onChange={setPicked} />
                {section === "assistant" ? <><RuntimePanel host={host} /><NamingSetting host={host} />{instructionSettings && <InstructionSetting host={host} />}</>
                  : <><Delegation host={host} />{contextRefresh && <ContextSetting host={host} />}</>}
              </>
            );

  return (
    <section aria-label={t("settings.title")} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar hostId={section === "assistant" || section === "delegation" ? host.id : LOCAL_HOST}>
        <div className="mr-1.5 min-w-0 flex-1"><h3 className="mx-auto max-w-[720px] truncate text-page">{t(current.label)}</h3></div>
      </TopBar>
      <div key={section} className="quiet-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[768px] px-6 pt-1 pb-6">{body}</div>
      </div>
    </section>
  );
}
