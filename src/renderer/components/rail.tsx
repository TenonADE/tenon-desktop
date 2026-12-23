import type { PluginIcon } from "@tenonade/protocol";
import { Blocks, MessagesSquare, Settings, SquarePen, Waypoints, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { localized, useT } from "@/i18n";
import { superAgent } from "@/lib/plugins";
import { shortcut } from "@/lib/shortcuts";
import { newDraft, selectSession, setPage } from "@/state/actions";
import { useShell } from "@/state/shell";
import { composerHost, useApp } from "@/state/store";
import { PanelIcon } from "./panels/panel-icon";
import { pageId } from "./panels/plugin-page";
import { railButton } from "./rail-button";
import { openSuperAgent, superAgentLabel, useSuperAgent } from "./use-super-agent";

function RailButton({ icon: Icon, label, keys, active, disabled, onClick }: {
  icon: LucideIcon | PluginIcon; label: string; keys?: string; active?: boolean; disabled?: boolean; onClick(): void;
}) {
  return (
    <Tooltip content={label} shortcut={keys} side="right">
      <button type="button" aria-label={label} aria-current={active || undefined} disabled={disabled} onClick={onClick} className={railButton}>
        {typeof Icon === "string" ? <PanelIcon name={Icon} /> : <Icon />}
      </button>
    </Tooltip>
  );
}

/** 最左一条图标栏，收起侧栏后仍保留。 */
export function Rail() {
  const t = useT();
  const selectedId = useApp((state) => state.selectedId);
  const page = useApp((state) => state.page);
  const pluginsSupported = useApp((state) => composerHost(state).features.plugins);
  const inAgent = useApp((state) => !!superAgent(selectedId ? state.sessions[selectedId]?.session?.plugins : state.draft.plugins, composerHost(state).plugins));
  const agent = useSuperAgent();
  const hostId = useApp((state) => composerHost(state).id);
  const plugins = useApp((state) => composerHost(state).plugins);
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (selectedId && !inAgent) last.current = selectedId;
  }, [selectedId, inAgent]);
  // 回到刚才看的任务；还没看过时打开列表里的第一个，一个都没有时新建。
  const openTasks = () => {
    useShell.setState({ open: true });
    const { sessionOrder, sessions, hosts } = useApp.getState();
    // 总管有自己的入口，不算在内。
    const tasks = sessionOrder.filter((id) => !superAgent(sessions[id]?.session?.plugins, hosts[sessions[id]?.hostId ?? ""]?.plugins ?? []));
    // 上次打开的任务可能已经归档。
    const id = last.current && tasks.includes(last.current) ? last.current : tasks[0];
    if (id) selectSession(id);
    else newDraft();
  };
  return (
    <div role="group" aria-label={t("sidebar.entries")} className="drag relative z-10 flex w-13 shrink-0 flex-col items-center gap-1 border-r border-line bg-sidebar pt-[17px] pb-3">
      <RailButton icon={SquarePen} label={t("app.newSession")} keys={shortcut("N")} active={!page && !selectedId && !inAgent} onClick={() => newDraft()} />
      <span className="my-1 h-px w-4.5 bg-line-strong" />
      <RailButton icon={MessagesSquare} label={t("sidebar.tasks")} active={!page && !!selectedId && !inAgent} onClick={openTasks} />
      {agent && (
        <RailButton icon={Waypoints} label={superAgentLabel(agent)} active={!page && inAgent} disabled={agent.status === "starting"} onClick={() => void openSuperAgent(agent)} />
      )}
      {plugins.filter((plugin) => plugin.enabled).flatMap(({ manifest }) => (manifest.contributes.pages ?? []).map((view) => {
        const id = pageId(hostId, manifest.id, view.id);
        return <RailButton key={id} icon={view.icon} label={localized(view.title)} active={page === id} onClick={() => setPage(id)} />;
      }))}
      {pluginsSupported && (
        <RailButton icon={Blocks} label={t("pages.plugins")} active={page === "plugins"} onClick={() => setPage("plugins")} />
      )}
      <span className="flex-1" />
      <RailButton icon={Settings} label={t("app.settings")} keys={shortcut(",")} active={page === "settings"} onClick={() => setPage("settings")} />
    </div>
  );
}
