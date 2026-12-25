import type { PluginInfo } from "@tenonade/protocol";
import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { coordinatorPlugin } from "@/lib/plugins";
import { errorText, startPlugin } from "@/state/actions";
import { startHostId, useShell, useShownHosts } from "@/state/shell";
import { canTogglePlugin, isScratch, sessionHost, sessionProject, useApp, type HostState } from "@/state/store";

/** 一台电脑上能用来新建总管的插件。没装、那台电脑的版本较旧，或没启用又不能从这里启用时返回 undefined。 */
export function agentPlugin(host: HostState): PluginInfo | undefined {
  if (!host.features.sessionCollaboration || !host.features.topics) return undefined;
  const plugin = coordinatorPlugin(host.plugins);
  return plugin && (plugin.enabled || canTogglePlugin(host, plugin)) ? plugin : undefined;
}

/** 新任务所在电脑的总管插件。 */
export function useSuperAgent() {
  const shown = useShownHosts();
  return useApp((state) => agentPlugin(state.hosts[startHostId(state, shown)]!));
}

export const superAgentLabel = (agent: PluginInfo) => t(agent.enabled ? "app.newSuperAgent" : "app.enableAgent");

/** 打开新建总管的弹窗，插件没启用时先启用。正看着某个项目的任务时，预选这个项目。 */
export async function openSuperAgent(agent: PluginInfo): Promise<void> {
  const state = useApp.getState();
  const { selectedId, page } = state;
  const hostId = startHostId(state);
  const project = selectedId && !page && sessionHost(state, selectedId)?.id === hostId ? sessionProject(state, selectedId) : undefined;
  try {
    if (!agent.enabled) await startPlugin(hostId, agent.manifest.id);
    useShell.setState({ newAgent: { hostId, projectId: project && !isScratch(project) ? project.id : undefined } });
  } catch (error) {
    toastError(t("plugin.enableFailed"), errorText(error));
  }
}
