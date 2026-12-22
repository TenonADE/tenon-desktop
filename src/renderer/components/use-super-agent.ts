import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { coordinatorPlugin } from "@/lib/plugins";
import { errorText, newDraft, startPlugin } from "@/state/actions";
import { canTogglePlugin, composerHost, useApp } from "@/state/store";

/** 总管插件。没装、当前电脑不支持，或没启用又不能从这里启用时返回 undefined。 */
export function useSuperAgent() {
  return useApp((state) => {
    const host = composerHost(state);
    if (!host.features.sessionCollaboration) return undefined;
    const plugin = coordinatorPlugin(host.plugins);
    return plugin && (plugin.enabled || canTogglePlugin(host, plugin)) ? plugin : undefined;
  });
}

type SuperAgent = NonNullable<ReturnType<typeof useSuperAgent>>;

export const superAgentLabel = (agent: SuperAgent) => t(agent.enabled ? "app.newSuperAgent" : "app.enableAgent");

/** 新建总管任务，插件没启用时先启用。 */
export async function openSuperAgent(agent: SuperAgent): Promise<void> {
  const hostId = composerHost(useApp.getState()).id;
  try {
    if (!agent.enabled) await startPlugin(hostId, agent.manifest.id);
    newDraft({ hostId, coordinator: true });
  } catch (error) {
    toastError(t("plugin.enableFailed"), errorText(error));
  }
}
