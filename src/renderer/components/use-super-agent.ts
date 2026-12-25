import type { PluginInfo } from "@tenonade/protocol";
import { toastError, toastManager } from "@/components/ui/toast";
import { t } from "@/i18n";
import { coordinatorPlugin } from "@/lib/plugins";
import { errorText, startPlugin } from "@/state/actions";
import { startHostId, useShell, useShownHosts } from "@/state/shell";
import { canTogglePlugin, useApp, type HostState } from "@/state/store";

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

/** 打开新建总管的弹窗，插件没启用时先启用。 */
export async function openSuperAgent(agent: PluginInfo): Promise<void> {
  const hostId = startHostId(useApp.getState());
  try {
    if (!agent.enabled) {
      await startPlugin(hostId, agent.manifest.id);
      toastManager.add({ title: t("app.agentEnabled"), description: t("app.agentEnabledHint") });
    }
    useShell.setState({ newAgent: hostId });
  } catch (error) {
    toastError(t("plugin.enableFailed"), errorText(error));
  }
}
