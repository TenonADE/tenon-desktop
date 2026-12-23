import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { coordinatorPlugin } from "@/lib/plugins";
import { errorText, newDraft, startPlugin } from "@/state/actions";
import { startHostId, useShownHosts } from "@/state/shell";
import { canTogglePlugin, useApp } from "@/state/store";

/** 新任务所在电脑的总管插件。没装、那台电脑的版本较旧，或没启用又不能从这里启用时返回 undefined。 */
export function useSuperAgent() {
  const shown = useShownHosts();
  return useApp((state) => {
    const host = state.hosts[startHostId(state, shown)]!;
    if (!host.features.sessionCollaboration || !host.features.topics) return undefined;
    const plugin = coordinatorPlugin(host.plugins);
    return plugin && (plugin.enabled || canTogglePlugin(host, plugin)) ? plugin : undefined;
  });
}

type SuperAgent = NonNullable<ReturnType<typeof useSuperAgent>>;

export const superAgentLabel = (agent: SuperAgent) => t(agent.enabled ? "app.newSuperAgent" : "app.enableAgent");

/** 新建总管任务，插件没启用时先启用。 */
export async function openSuperAgent(agent: SuperAgent): Promise<void> {
  const hostId = startHostId(useApp.getState());
  try {
    if (!agent.enabled) await startPlugin(hostId, agent.manifest.id);
    newDraft({ hostId, coordinator: true });
  } catch (error) {
    toastError(t("plugin.enableFailed"), errorText(error));
  }
}
