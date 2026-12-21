import { Bot, PenSquare, Plus, Settings, ShieldCheck, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { errorText, newDraft, setPluginEnabled, setSettingsOpen, simulateDisconnect } from "@/state/actions";
import { superAgent } from "@/lib/plugins";
import { toastError } from "@/components/ui/toast";
import { currentPeer } from "@/state/session-reducer";
import { sessionRuntimeLabel, useApp } from "@/state/store";
import { Composer } from "./composer";
import { ConnectHostDialog } from "./connect-host-dialog";
import { ConnectionBanner } from "./connection-banner";
import { MirrorPill } from "./mirror-pill";
import { SessionSettings } from "./settings/session-settings";
import { SettingsDialog } from "./settings/settings-dialog";
import { HostSwitcher } from "./sidebar/host-switcher";
import { SessionList } from "./sidebar/session-list";
import { DelegatedFrom, ForkedFrom } from "./thread/delegation-entries";
import { Thread } from "./thread/thread";
import { TurnStatus } from "./thread/turn-status";
import { useT } from "@/i18n";

const isMac = window.tenon?.platform === "darwin";

function Sidebar() {
  const t = useT();
  const mock = useApp((state) => state.mock);
  const drafting = useApp((state) => state.selectedId === null && !superAgent(state.draft.plugins));
  const agent = useApp((state) => state.features.sessionCollaboration && state.plugins.find(
    (p) => p.manifest.id === "super-agent" && p.manifest.contributes.coordinator,
  ));
  const local = useApp((state) => !state.host);
  const openAgent = async () => {
    if (!agent) return;
    try {
      if (!agent.enabled) {
        const plugin = await setPluginEnabled(agent.manifest.id, true);
        if (plugin.status === "failed") throw new Error(plugin.error);
      }
      newDraft(true);
    } catch (error) {
      toastError(t("plugin.enableFailed"), errorText(error));
    }
  };
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line-subtle bg-sidebar">
      <div className={cn("drag flex h-11 shrink-0 items-center justify-end gap-1 px-2", isMac && "pl-20")}>
        <Tooltip content={t("app.newSession")} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("app.newSession")}
            className={cn("no-drag", drafting && "bg-hover text-fg")}
            onClick={() => newDraft()}
          >
            <PenSquare />
          </Button>
        </Tooltip>
      </div>
      {!mock && <HostSwitcher />}
      {agent && (agent.enabled || local) && (
        <Button variant="ghost" size="sm" className="mx-2 mb-2 justify-start" onClick={() => void openAgent()}
          disabled={agent.status === "starting"}>
          <Bot />{t(agent.enabled ? "app.newSuperAgent" : "app.enableAgent")}
          {agent.enabled && <Plus className="ml-auto" />}
        </Button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SessionList />
      </div>
      <div className="flex items-center gap-2 border-t border-line-subtle px-3 py-2">
        <Tooltip content={t("app.settings")}>
          <Button variant="ghost" size="icon-sm" aria-label={t("app.settings")} onClick={() => setSettingsOpen(true)}>
            <Settings />
          </Button>
        </Tooltip>
        {mock && (
          <>
            <Pill>{t("app.mock")}</Pill>
            <Tooltip content={t("app.simulateDisconnectTip")}>
              <Button variant="ghost" size="icon-sm" aria-label={t("app.simulateDisconnect")} onClick={simulateDisconnect}>
                <Unplug />
              </Button>
            </Tooltip>
          </>
        )}
      </div>
    </aside>
  );
}

function Header() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.title : undefined));
  const agent = useApp((state) => !!superAgent(selectedId ? state.sessions[selectedId]?.session?.plugins : state.draft.plugins));
  const runtime = useApp((state) => {
    const slice = selectedId ? state.sessions[selectedId] : undefined;
    return slice ? sessionRuntimeLabel(state, slice.session?.runtimeId, currentPeer(slice)) : undefined;
  });
  const unattended = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.unattended === true : false));
  return (
    <header className="drag flex h-11 shrink-0 items-center gap-2 border-b border-line-subtle px-4">
      <h1 className="min-w-0 truncate text-[13px] font-semibold">{selectedId ? title || t("common.unnamedSession") : t(agent ? "app.newSuperAgent" : "app.newSession")}</h1>
      {selectedId && agent && <Pill><Bot />{t("app.superAgent")}</Pill>}
      {runtime && <Pill>{runtime}</Pill>}
      {selectedId && <MirrorPill sessionId={selectedId} />}
      {unattended && (
        <Pill className="border-status-waiting text-status-waiting"><ShieldCheck />{t("app.unattended")}</Pill>
      )}
      {selectedId && <SessionSettings key={selectedId} sessionId={selectedId} />}
    </header>
  );
}

function DraftEmpty() {
  const t = useT();
  const agent = useApp((state) => !!superAgent(state.draft.plugins));
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 text-center">
      <h2 className="text-base font-semibold">{t(agent ? "app.newSuperAgent" : "app.draftTitle")}</h2>
      <p className="text-fg-muted">{t(agent ? "app.agentHint" : "app.draftHint")}</p>
    </div>
  );
}

export function AppShell() {
  const selectedId = useApp((state) => state.selectedId);
  const hostId = useApp((state) => state.host?.id);
  return (
    <div className="flex h-full">
      <Sidebar />
      <main key={hostId ?? "local"} className="flex min-w-0 flex-1 flex-col bg-app">
        <Header />
        <ConnectionBanner />
        {selectedId && <DelegatedFrom sessionId={selectedId} />}
        {selectedId && <ForkedFrom sessionId={selectedId} />}
        {selectedId ? <Thread sessionId={selectedId} /> : <DraftEmpty />}
        {selectedId && <TurnStatus sessionId={selectedId} />}
        <Composer />
      </main>
      <SettingsDialog />
      <ConnectHostDialog />
    </div>
  );
}
