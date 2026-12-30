// 插件页：两列卡片列出已安装的插件，点卡片进入详情；本机可从目录安装。
import type { PluginInfo, PluginPreview } from "@tenonade/protocol";
import { ArrowLeftIcon, FolderOpenIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { HostPicker } from "@/components/computers/host-picker";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { PageHeading, TopBar, pageColumn } from "@/components/top-bar";
import { useEscape } from "@/components/use-escape";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { pluginEnabled, isBuiltinCoordinator, pluginPurpose } from "@/lib/plugins";
import { errorText, inspectPlugin, setPage, setPluginEnabled } from "@/state/actions";
import { chooseHost, pickPageHost, useShell, useShownHosts } from "@/state/shell";
import { canTogglePlugin, LOCAL_HOST, useApp, type HostState } from "@/state/store";
import { PluginDetail } from "./detail";
import { PluginStatus } from "./plugin-status";
import { PreviewDialog } from "./preview";

function PluginCard({ host, plugin, onOpen }: { host: HostState; plugin: PluginInfo; onOpen(): void }) {
  const t = useT();
  const { manifest } = plugin;
  const name = localized(manifest.name);
  const [busy, setBusy] = useState(false);
  const purpose = pluginPurpose(manifest);

  async function toggle(enabled: boolean) {
    setBusy(true);
    try {
      await setPluginEnabled(host.id, manifest.id, enabled);
    } catch (error) {
      toastError(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li aria-label={t("plugin.itemLabel", { name })} className="flex min-w-0 items-start gap-3 rounded-lg bg-card p-4 shadow-card">
      <button
        type="button" onClick={onOpen} aria-label={t("pages.detailOf", { name })}
        className="flex min-w-0 flex-1 flex-col items-start gap-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span className="flex min-w-0 max-w-full items-center gap-2">
          <span className="min-w-0 truncate font-semibold text-fg">{name}</span>
          {plugin.builtin && <Pill className="shrink-0">{t("plugin.builtin")}</Pill>}
          <span className="shrink-0 text-meta text-fg-subtle">v{manifest.version}</span>
        </span>
        {purpose && <span className="wrap-anywhere text-meta text-fg-muted">{purpose}</span>}
        <PluginStatus status={plugin.status} />
      </button>
      {canTogglePlugin(host, plugin) && (isBuiltinCoordinator(plugin) ? (
        (!plugin.enabled || plugin.status === "failed") && (
          <Button size="sm" disabled={busy} onClick={() => void toggle(true)}>{t(plugin.enabled ? "common.retry" : "plugin.enable")}</Button>
        )
      ) : (
        <Toggle label={t("plugin.enable")} checked={pluginEnabled(plugin)} disabled={busy} onChange={(enabled) => void toggle(enabled)} />
      ))}
    </li>
  );
}

export function PluginsPage() {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const ids = useShownHosts().filter((id) => hosts[id]?.features.plugins);
  const picked = useShell((state) => state.pageHosts.plugins);
  const host = hosts[chooseHost(hosts, ids, picked) ?? LOCAL_HOST]!;
  const { plugins } = host;
  const local = host.id === LOCAL_HOST;
  const [selected, setSelected] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<{ path: string; preview: PluginPreview }>();

  async function pick() {
    setPicking(true);
    try {
      const path = await window.tenon?.pickDirectory(t("plugin.pickTitle"));
      if (path) setPreview({ path, preview: await inspectPlugin(path) });
    } catch (error) {
      toastError(t("plugin.previewFailed"), errorText(error));
    } finally {
      setPicking(false);
    }
  }

  const current = selected ? plugins.find((plugin) => plugin.manifest.id === selected) : undefined;
  const back = () => (current ? setSelected(undefined) : setPage(undefined));
  useEscape(back);
  const computer = <HostPicker ids={ids} value={host.id} onChange={(id) => { setSelected(undefined); pickPageHost("plugins", id); }} />;
  return (
    <section aria-label={t("pages.plugins")} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar hostId={host.id}>
        <Button variant="ghost" size="sm" className="no-drag -ml-2" onClick={back}><ArrowLeftIcon />{t("pages.back")}</Button>
      </TopBar>
      {current ? (
        <PluginDetail key={current.manifest.id} plugin={current} host={host} onBack={back} computer={computer} />
      ) : (
        <>
          <PageHeading title={t("pages.plugins")} width="max-w-[860px]">
            {computer}
            {local && (
              <Button size="sm" className="bg-raised" disabled={picking} onClick={() => void pick()}>
                {picking ? <Spinner /> : <FolderOpenIcon />}{t("plugin.installFromDir")}
              </Button>
            )}
          </PageHeading>
          <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
            <div className={cn(pageColumn, "max-w-[860px] pb-8")}>
              {!local && <p role="note" className="mb-4 text-meta text-fg-muted">{host.features.builtinPlugins ? t("plugin.remoteNote", { name: host.name }) : t("plugin.readOnlyNote")}</p>}
              {plugins.length ? (
                <>
                  <h3 className="mb-2 flex min-h-6 items-center px-1 text-meta font-medium text-fg-muted">{t("plugin.installedList")}</h3>
                  <ul aria-label={t("plugin.installedList")} className="grid grid-cols-1 gap-3 @min-[640px]:grid-cols-2">
                    {plugins.map((plugin) => (
                      <PluginCard key={`${host.id}/${plugin.manifest.id}`} host={host} plugin={plugin} onOpen={() => setSelected(plugin.manifest.id)} />
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-meta text-fg-subtle">{t("plugin.none")}</p>
              )}
            </div>
          </div>
        </>
      )}
      {preview && <PreviewDialog path={preview.path} preview={preview.preview} onClose={() => setPreview(undefined)} />}
    </section>
  );
}
