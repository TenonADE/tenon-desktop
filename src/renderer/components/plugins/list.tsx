// 插件页：两列卡片列出已安装的插件，点卡片进入详情；本机可从目录安装。
import type { PluginInfo, PluginPreview } from "@tenonade/protocol";
import { ArrowLeft, FolderOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { TopBar } from "@/components/top-bar";
import { useEscape } from "@/components/use-escape";
import { localized, useT } from "@/i18n";
import { pluginPurpose } from "@/lib/plugins";
import { errorText, inspectPlugin, setPage, setPluginEnabled } from "@/state/actions";
import { canTogglePlugin, composerHost, hostName, LOCAL_HOST, useApp } from "@/state/store";
import { PluginDetail } from "./detail";
import { PluginStatus } from "./plugin-status";
import { PreviewDialog } from "./preview";

function PluginCard({ plugin, onOpen }: { plugin: PluginInfo; onOpen(): void }) {
  const t = useT();
  const hostId = useApp((state) => composerHost(state).id);
  const canToggle = useApp((state) => canTogglePlugin(composerHost(state), plugin));
  const { manifest } = plugin;
  const name = localized(manifest.name);
  const [busy, setBusy] = useState(false);
  const purpose = pluginPurpose(manifest);

  async function toggle(enabled: boolean) {
    setBusy(true);
    try {
      await setPluginEnabled(hostId, manifest.id, enabled);
    } catch (error) {
      toastError(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li aria-label={t("plugin.itemLabel", { name })} className="flex min-w-0 items-start gap-3 rounded-lg border border-line p-3.5">
      <button
        type="button" onClick={onOpen} aria-label={t("pages.detailOf", { name })}
        className="flex min-w-0 flex-1 flex-col items-start gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span className="flex min-w-0 max-w-full items-center gap-2">
          <span className="min-w-0 truncate font-medium text-fg">{name}</span>
          {plugin.builtin && <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-fg-muted">{t("plugin.builtin")}</span>}
          <span className="shrink-0 text-xs text-fg-subtle">v{manifest.version}</span>
        </span>
        {purpose && <span className="text-xs text-fg-muted">{purpose}</span>}
        <PluginStatus status={plugin.status} />
      </button>
      {canToggle && (
        <Toggle label={t("plugin.enable")} checked={plugin.enabled} disabled={busy} onChange={(enabled) => void toggle(enabled)} />
      )}
    </li>
  );
}

export function PluginsPage() {
  const t = useT();
  const local = useApp((state) => composerHost(state).id === LOCAL_HOST);
  const name = useApp((state) => hostName(composerHost(state)));
  const canToggleBuiltin = useApp((state) => composerHost(state).features.builtinPlugins);
  const plugins = useApp((state) => composerHost(state).plugins);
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
  return (
    <section aria-label={t("pages.plugins")} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar>
        <Button variant="ghost" size="sm" className="no-drag -ml-2" onClick={back}><ArrowLeft />{t("pages.back")}</Button>
      </TopBar>
      <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
        {current ? (
          <PluginDetail key={current.manifest.id} plugin={current} local={local} onBack={back} />
        ) : (
          <div className="mx-auto max-w-[860px] px-6 pt-1 pb-6 @max-[480px]:px-4">
            <div className="mb-4 flex min-w-0 items-center gap-3">
              <h2 className="min-w-0 flex-1 text-[22px] leading-8 font-medium tracking-[-0.01em] text-fg">{t("pages.plugins")}</h2>
              {local && (
                <Button size="sm" disabled={picking} onClick={() => void pick()}>
                  {picking ? <Spinner /> : <FolderOpen />}{t("plugin.installFromDir")}
                </Button>
              )}
            </div>
            {!local && <p role="note" className="mb-4 text-xs text-fg-muted">{canToggleBuiltin ? t("plugin.remoteNote", { name }) : t("plugin.readOnlyNote")}</p>}
            {plugins.length ? (
              <ul aria-label={t("plugin.installedList")} className="grid grid-cols-1 gap-2.5 @min-[640px]:grid-cols-2">
                {plugins.map((plugin) => (
                  <PluginCard key={plugin.manifest.id} plugin={plugin} onOpen={() => setSelected(plugin.manifest.id)} />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-fg-subtle">{t("plugin.none")}</p>
            )}
          </div>
        )}
      </div>
      {preview && <PreviewDialog path={preview.path} preview={preview.preview} onClose={() => setPreview(undefined)} />}
    </section>
  );
}
