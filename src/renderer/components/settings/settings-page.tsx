// 设置页：左侧分类，右侧内容。⌘, 打开，Esc 或返回回到刚才的任务或首页。
import { ArrowLeftIcon, DevicesIcon, SlidersHorizontalIcon, KeyboardIcon, PaletteIcon, RobotIcon, ShieldCheckIcon, type Icon as IconType } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Toggle } from "@/components/ui/toggle";
import { TopBar } from "@/components/top-bar";
import { useEscape } from "@/components/use-escape";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { loadAgentApproval, loadGlobalDelegationTools, setGlobalDelegationTools, setPage } from "@/state/actions";
import { LOCAL_HOST, type HostState } from "@/state/store";
import type { MessageKey } from "../../../shared/i18n";
import { AgentApprovalSettings } from "./agent-approval-settings";
import { AppearanceSettings } from "./appearance-settings";
import { BackgroundSetting } from "./background-setting";
import { ContextSetting } from "./context-setting";
import { ComputersPanel } from "./computers-panel";
import { ComputerSelect, useSettingComputer } from "./group";
import { InstructionSetting } from "./instruction-setting";
import { LanguageSetting } from "./language-setting";
import { LogSetting } from "./log-setting";
import { NamingSetting } from "./naming-setting";
import { UpdateSetting } from "./update-setting";
import { RuntimePanel } from "./runtime-panel";

type Section = "general" | "appearance" | "assistant" | "computers" | "delegation" | "shortcuts";

const SECTIONS: { id: Section; icon: IconType; label: MessageKey }[] = [
  { id: "general", icon: SlidersHorizontalIcon, label: "pages.settings.general" },
  { id: "appearance", icon: PaletteIcon, label: "theme.title" },
  { id: "assistant", icon: RobotIcon, label: "settings.runtime" },
  { id: "computers", icon: DevicesIcon, label: "pages.settings.computers" },
  { id: "delegation", icon: ShieldCheckIcon, label: "pages.settings.delegation" },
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
    <div>
      <ul aria-label={t("pages.settings.shortcuts")} className="flex flex-col">
        {rows.map(([label, keys]) => (
          <li key={label} className="flex min-h-10 items-center gap-3 border-b border-line-subtle py-2 text-ui last:border-b-0">
            <span className="min-w-0 flex-1">{t(label)}</span>
            <Kbd className="shrink-0 text-meta">{keys}</Kbd>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-meta text-fg-subtle">{t("pages.shortcutsNote")}</p>
    </div>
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
    <>
      <Toggle
        label={t("settings.delegationTools")}
        description={t("settings.delegationToolsDesc")}
        checked={host.globalDelegationTools}
        onChange={(enabled) => void setGlobalDelegationTools(id, enabled)}
      />
      <AgentApprovalSettings host={host} />
    </>
  );
}

export function SettingsPage() {
  const t = useT();
  const { hosts, host, setPicked } = useSettingComputer();
  const [section, setSection] = useState<Section>("general");
  useEscape(() => setPage(undefined));
  const current = SECTIONS.find((item) => item.id === section)!;

  const body = section === "general" ? <><LanguageSetting /><BackgroundSetting /><NamingSetting /><ContextSetting /><InstructionSetting /><UpdateSetting /><LogSetting /></>
    : section === "appearance" ? <AppearanceSettings />
      : section === "computers" ? <ComputersPanel />
        : section === "shortcuts" ? <Shortcuts />
        : host && (
          <>
            {hosts.length > 1 && <ComputerSelect hosts={hosts} value={host.id} onChange={setPicked} />}
            {section === "assistant" ? <RuntimePanel host={host} /> : <Delegation host={host} />}
          </>
        );

  return (
    <section aria-label={t("settings.title")} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar hostId={section === "assistant" || section === "delegation" ? host?.id : LOCAL_HOST}>
        <Button variant="ghost" size="sm" className="no-drag -ml-2" onClick={() => setPage(undefined)}><ArrowLeftIcon />{t("pages.back")}</Button>
        <h2 className="text-title font-semibold text-fg">{t("settings.title")}</h2>
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col @min-[560px]:flex-row">
        <div
          role="group" aria-label={t("pages.settings.nav")}
          className="flex shrink-0 flex-wrap gap-0.5 px-3 py-2 @min-[560px]:w-[200px] @min-[560px]:flex-col @min-[560px]:flex-nowrap @min-[560px]:overflow-y-auto @min-[560px]:border-r @min-[560px]:border-line @min-[560px]:px-2 @min-[560px]:pt-1"
        >
          {SECTIONS.map(({ id, icon: Icon, label }) => (
            <button
              key={id} type="button" aria-current={id === section ? "page" : undefined} onClick={() => setSection(id)}
              className={cn(
                "flex h-button items-center gap-2 rounded-md px-2 text-left text-ui whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus",
                id === section ? "bg-selected text-fg" : "text-fg-body hover:bg-hover hover:text-fg",
              )}
            >
              <Icon aria-hidden className="size-icon-toolbar shrink-0 text-fg-muted" />{t(label)}
            </button>
          ))}
        </div>
        <div className="quiet-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[720px] px-6 pt-1 pb-6 @max-[480px]:px-4">
            <h3 className="mb-4 text-page font-medium tracking-[-0.01em] text-fg">{t(current.label)}</h3>
            {body}
          </div>
        </div>
      </div>
    </section>
  );
}
