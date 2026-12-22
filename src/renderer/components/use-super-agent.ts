import { toastError } from "@/components/ui/toast";
import { t } from "@/i18n";
import { coordinatorPlugin } from "@/lib/plugins";
import { errorText, newDraft, setPluginEnabled } from "@/state/actions";
import { composerHost, LOCAL_HOST, useApp } from "@/state/store";

/** 总管插件。没装、当前电脑不支持，或在远端且没启用时返回 undefined（启用只限本机）。 */
export function useSuperAgent() {
  return useApp((state) => {
    const host = composerHost(state);
    if (!host.features.sessionCollaboration) return undefined;
    const plugin = coordinatorPlugin(host.plugins);
    return plugin && (plugin.enabled || host.id === LOCAL_HOST) ? plugin : undefined;
  });
}

type SuperAgent = NonNullable<ReturnType<typeof useSuperAgent>>;

export const superAgentLabel = (agent: SuperAgent) => t(agent.enabled ? "app.newSuperAgent" : "app.enableAgent");

/** 新建总管任务，插件没启用时先启用。 */
export async function openSuperAgent(agent: SuperAgent): Promise<void> {
  const hostId = composerHost(useApp.getState()).id;
  try {
    if (!agent.enabled) {
      const plugin = await setPluginEnabled(agent.manifest.id, true);
      if (plugin.status === "failed") throw new Error(plugin.error);
    }
    newDraft({ hostId, coordinator: true });
  } catch (error) {
    toastError(t("plugin.enableFailed"), errorText(error));
  }
}
