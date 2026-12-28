// 插件详情：用途、开关、贡献（即权限）、面板、动作表单、失败原因和重试、移除。
// 只渲染清单和 daemon 返回的数据，渲染层不执行任何插件代码。移除只限本机，
// 其他电脑的内置插件在协商到 builtinPlugins 后可以启停、重试和改跨电脑开关，其余只读，面板和动作照常。
import type { PluginInfo, SetPluginEnabled } from "@tenonade/protocol";
import { useState, type ReactNode } from "react";
import { SettingsGroup } from "@/components/settings/group";
import { PageHeading, pageColumn } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { PanelIcon } from "@/components/panels/panel-icon";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { isBuiltinCoordinator, pluginPurpose } from "@/lib/plugins";
import { errorText, removePlugin, setPage, setPluginEnabled } from "@/state/actions";
import { openPanel, usePanelOptions, usePlace } from "@/state/panels";
import { canTogglePlugin, LOCAL_HOST, type HostState } from "@/state/store";
import { ActionForm } from "./action-form";
import { Contributions } from "./contributions";
import { PluginStatus } from "./plugin-status";

/** 单个插件的详情。移除成功后回到列表。 */
export function PluginDetail({ plugin, host, computer, onBack }: {
  plugin: PluginInfo; host: HostState; computer?: ReactNode; onBack(): void;
}) {
  const t = useT();
  const { manifest } = plugin;
  const hostId = host.id;
  const local = hostId === LOCAL_HOST;
  const canToggle = canTogglePlugin(host, plugin);
  const coordinator = isBuiltinCoordinator(plugin);
  const canAutoBind = host.features.builtinPlugins && plugin.autoBind !== undefined;
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = localized(manifest.name);
  const purpose = pluginPurpose(manifest);
  const panels = usePanelOptions(usePlace()).options.filter((option) => option.plugin === plugin);
  const running = plugin.status === "running" || plugin.status === "idle";
  // 只对列表项有意义的动作在面板里执行。
  const actions = manifest.contributes.actions?.filter((action) => !action.item) ?? [];

  async function run(title: string, task: () => Promise<unknown>) {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toastError(title, errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const enable = (enabled: boolean, change?: Pick<SetPluginEnabled, "autoBind">) =>
    run(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), () => setPluginEnabled(hostId, manifest.id, enabled, change));

  return (
    <>
      <PageHeading title={name} width="max-w-[768px]">{computer}</PageHeading>
      <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
        <div className={cn(pageColumn, "max-w-[768px] pb-8")}>
          <div className="mb-4 flex min-w-0 flex-wrap items-center gap-2">
            {plugin.builtin && <Pill className="bg-raised">{t("plugin.builtin")}</Pill>}
            <span className="text-meta text-fg-subtle">v{manifest.version}</span>
            <PluginStatus status={plugin.status} className="bg-raised" />
            {canToggle && (
              <span className="ml-auto flex gap-2 empty:hidden">
                {(plugin.status === "failed" || (coordinator && !plugin.enabled)) && (
                  <Button size="sm" className="bg-raised" disabled={busy} onClick={() => void enable(true)}>
                    {t(plugin.enabled ? "common.retry" : "plugin.enable")}
                  </Button>
                )}
                {local && !plugin.builtin && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>{t("common.remove")}</Button>}
              </span>
            )}
          </div>
          {plugin.error && <p role="alert" className="mb-4 wrap-anywhere text-meta text-status-error">{plugin.error}</p>}

          {purpose && (
            <SettingsGroup title={t("pages.purpose")} bodyClassName="py-3">
              <p className="wrap-anywhere text-ui text-fg-body">{purpose}</p>
            </SettingsGroup>
          )}

          {canToggle && !coordinator && (
            <SettingsGroup>
              <Toggle
                label={t("plugin.enable")}
                description={t(plugin.autoBind !== undefined ? "plugin.memoryDesc"
                  : manifest.activation ? "plugin.onDemandDesc" : "plugin.enableDesc")}
                checked={plugin.enabled}
                disabled={busy}
                onChange={(enabled) => void enable(enabled)}
              />
              {canAutoBind && (
                <Toggle
                  label={t("plugin.autoBind")}
                  description={t("plugin.autoBindDesc")}
                  checked={!!plugin.autoBind}
                  disabled={busy || !plugin.enabled}
                  onChange={(autoBind) => void enable(true, { autoBind })}
                />
              )}
            </SettingsGroup>
          )}

          <SettingsGroup title={t("plugin.permissions")} bodyClassName="py-3">
            <Contributions manifest={manifest} showHeading={false} />
            {!!plugin.estimatedTokens && (
              <p className="mt-2 text-meta text-fg-muted">{t("plugin.estimateBefore")} {plugin.estimatedTokens} {t("plugin.estimateAfter")}</p>
            )}
          </SettingsGroup>
          {!!manifest.contributes.panels?.length && (
            <SettingsGroup title={t("panels.offered")} bodyClassName="py-3 text-meta">
              {panels.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {panels.map(({ panel }) => (
                    <Button key={panel.id} size="sm" title={t("panels.openHere")} onClick={() => { setPage(undefined); openPanel(manifest.id, panel.id); }}>
                      <PanelIcon name={panel.icon} />{localized(panel.title)}
                    </Button>
                  ))}
                </div>
              )}
              <p className="text-fg-subtle">{t("panels.pairedNote")}</p>
            </SettingsGroup>
          )}
          {running && actions.length > 0 && (
            <SettingsGroup title={t("plugin.actions")} bodyClassName="divide-y divide-line-subtle py-0">
              {actions.map((action) => <ActionForm key={action.id} hostId={hostId} target={{ pluginId: manifest.id }} action={action} className="rounded-none bg-transparent px-0 py-3" />)}
            </SettingsGroup>
          )}
        </div>
      </div>

      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogPopup title={t("plugin.removeTitle", { name })} description={t("plugin.removeDesc")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" onClick={() => {
              setRemoving(false);
              void run(t("plugin.removeFailed"), async () => { await removePlugin(manifest.id); onBack(); });
            }}>{t("common.remove")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
