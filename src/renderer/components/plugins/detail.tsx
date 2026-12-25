// 插件详情：用途、开关、贡献（即权限）、面板、动作表单、失败原因和重试、跨电脑通道和移除。
// 只渲染清单和 daemon 返回的数据，渲染层不执行任何插件代码。移除只限本机，
// 其他电脑的内置插件在协商到 builtinPlugins 后可以启停、重试和改跨电脑开关，其余只读，面板和动作照常。
import type { PluginInfo, SetPluginEnabled } from "@tenonade/protocol";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { PanelIcon } from "@/components/panels/panel-icon";
import { localized, useT } from "@/i18n";
import { pluginPurpose } from "@/lib/plugins";
import { errorText, removePlugin, setPage, setPluginEnabled } from "@/state/actions";
import { openPanel, usePanelOptions, usePlace } from "@/state/panels";
import { canTogglePlugin, LOCAL_HOST, type HostState } from "@/state/store";
import { ActionForm } from "./action-form";
import { Contributions } from "./contributions";
import { PluginStatus } from "./plugin-status";

/** 单个插件的详情。移除成功后回到列表。 */
export function PluginDetail({ plugin, host, onBack }: { plugin: PluginInfo; host: HostState; onBack(): void }) {
  const t = useT();
  const { manifest } = plugin;
  const hostId = host.id;
  const local = hostId === LOCAL_HOST;
  const canToggle = canTogglePlugin(host, plugin);
  const canAutoBind = host.features.builtinPlugins && plugin.autoBind !== undefined;
  const [confirm, setConfirm] = useState<"peer" | "remove">();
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
  const enable = (enabled: boolean, change?: Pick<SetPluginEnabled, "peer" | "autoBind">) =>
    run(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), () => setPluginEnabled(hostId, manifest.id, enabled, change));

  return (
    <div className="mx-auto max-w-[760px] px-6 pt-1 pb-6 @max-[480px]:px-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="min-w-0 truncate text-page text-fg">{name}</h2>
        {plugin.builtin && <Pill className="bg-raised">{t("plugin.builtin")}</Pill>}
        <span className="shrink-0 text-meta text-fg-subtle">v{manifest.version}</span>
        <PluginStatus status={plugin.status} className="bg-raised" />
        {canToggle && (
          <span className="ml-auto flex gap-1">
            {plugin.status === "failed" && (
              <Button size="sm" className="bg-raised" disabled={busy} onClick={() => void enable(true)}>{t("common.retry")}</Button>
            )}
            {local && !plugin.builtin && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("remove")}>{t("common.remove")}</Button>}
          </span>
        )}
      </div>
      {plugin.error && <p role="alert" className="mt-2 text-meta text-status-error">{plugin.error}</p>}

      {purpose && (
        <section className="mt-3.5 rounded-lg bg-raised px-4 py-3">
          <h3 className="mb-1 text-meta font-semibold text-link">{t("pages.purpose")}</h3>
          <p className="text-ui text-fg-body">{purpose}</p>
        </section>
      )}

      {canToggle ? (
        <div className="mt-3.5 rounded-lg bg-raised px-4 py-1.5">
          <Toggle
            label={t("plugin.enable")}
            description={t(plugin.autoBind !== undefined ? "plugin.memoryDesc"
              : plugin.builtin && manifest.contributes.workspaceProvider ? "plugin.mirrorDesc"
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
          {manifest.contributes.peer && (
            <Toggle
              label={t("plugin.peer")}
              description={plugin.peer ? t("plugin.peerMeaning") : t("plugin.peerOffDesc")}
              checked={plugin.peer}
              disabled={busy}
              onChange={(peer) => (peer ? setConfirm("peer") : void enable(plugin.enabled, { peer: false }))}
            />
          )}
        </div>
      ) : (
        manifest.contributes.peer && <p className="mt-3 text-meta text-fg-muted">{t(plugin.peer ? "plugin.peerIsOn" : "plugin.peerIsOff")}</p>
      )}

      <section className="mt-3.5 rounded-lg bg-raised px-4 py-3">
        <Contributions manifest={manifest} />
        {!!plugin.estimatedTokens && (
          <p className="mt-2 text-meta text-fg-muted">{t("plugin.estimateBefore")} {plugin.estimatedTokens} {t("plugin.estimateAfter")}</p>
        )}
      </section>
      {!!manifest.contributes.panels?.length && (
        <section className="mt-3.5 rounded-lg bg-raised px-4 py-3 text-meta">
          <div className="mb-1.5 font-semibold text-link">{t("panels.offered")}</div>
          {panels.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {panels.map(({ panel }) => (
                <Button key={panel.id} size="sm" title={t("panels.openHere")} onClick={() => { setPage(undefined); openPanel(manifest.id, panel.id); }}>
                  <PanelIcon name={panel.icon} />{localized(panel.title)}
                </Button>
              ))}
            </div>
          )}
          <p className="text-fg-subtle">{t("panels.pairedNote")}</p>
        </section>
      )}
      {running && actions.length > 0 && (
        <section className="mt-3.5 rounded-lg bg-raised px-4 py-3">
          <div className="mb-1.5 text-meta font-semibold text-link">{t("plugin.actions")}</div>
          <div className="flex flex-col gap-2">
            {actions.map((action) => <ActionForm key={action.id} hostId={hostId} target={{ pluginId: manifest.id }} action={action} />)}
          </div>
        </section>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "peer" ? (
          <DialogPopup title={t("plugin.peerConfirmTitle", { name })} description={t("plugin.peerMeaning")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void enable(plugin.enabled, { peer: true }); }}>{t("plugin.open")}</Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup title={t("plugin.removeTitle", { name })} description={t("plugin.removeDesc")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => {
                setConfirm(undefined);
                void run(t("plugin.removeFailed"), async () => { await removePlugin(manifest.id); onBack(); });
              }}>{t("common.remove")}</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </div>
  );
}
