// 一个面板的内容和它的各种状态：断线、插件停用、启动、失败、结束。右侧边栏和整页共用。
import type { PluginPage, PluginPanel } from "@tenonade/protocol";
import type { PanelUpdate } from "@tenonade/protocol/panel";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { localized, useT } from "@/i18n";
import { errorText, openPlugins, setPluginEnabled } from "@/state/actions";
import { missing, panelContext, placeSession, type PanelTab, type Place } from "@/state/panels";
import { canTogglePlugin, useApp } from "@/state/store";
import { NativeView } from "./native-view";
import { PanelNote } from "./panel-note";
import { WebPanel } from "./web-panel";

export function PanelBody({ tab, place, find, hidden, multiHost, onUpdate }: {
  tab: PanelTab;
  place: Place;
  /** 从清单里找到这个视图。 */
  find: "panels" | "pages";
  hidden?: boolean;
  multiHost?: boolean;
  onUpdate(change: PanelUpdate): void;
}) {
  const t = useT();
  const { hostId } = place;
  const { sessionId, projectId } = panelContext(place, tab);
  const host = useApp((state) => state.hosts[hostId]);
  const session = useApp((state) => placeSession(state, place));
  // attempt 变化时重新打开网页。
  const [attempt, setAttempt] = useState(0);
  const [ended, setEnded] = useState<{ reason: string | undefined }>();
  const plugin = host?.plugins.find((item) => item.manifest.id === tab.pluginId);
  const view: PluginPanel | PluginPage | undefined = plugin?.manifest.contributes[find]?.find((item) => item.id === tab.viewId);
  // 停用或重启过的插件恢复后直接重新打开，不停在上次的结束提示。
  if (ended && !(plugin?.enabled && (plugin.manifest.activation || plugin.status === "running"))) setEnded(undefined);
  const toPlugins = <Button onClick={() => openPlugins(hostId)}>{t("panels.goPlugins")}</Button>;

  // 已载入的多机网页在本机重连期间仍可用。重连后重新打开本机主通道。
  const online = host?.connection.status === "open";
  const [page, setPage] = useState<"loading" | "ready" | "offline">("loading");
  if (online && page === "offline") {
    setPage("loading");
    setAttempt(attempt + 1);
  }
  if (!online && page === "ready") setPage("offline");
  if (host && !online && page === "loading") return <PanelNote title={t("panels.offline")} icon={<Spinner />} />;
  if (host && !host.features.pluginPanels) return <PanelNote title={t("panels.old")} />;
  if (!host || !plugin || !view) return <PanelNote title={t("panels.missing")} detail={t("panels.missingDesc")}>{toPlugins}</PanelNote>;

  const { manifest, status } = plugin;
  const name = localized(manifest.name);
  const canToggle = canTogglePlugin(host, plugin);
  if (!plugin.enabled) {
    return (
      <PanelNote title={t("panels.disabled", { name })} detail={canToggle ? t("panels.disabledDesc") : t("panels.disabledRemote", { host: host.name })}>
        {toPlugins}
      </PanelNote>
    );
  }
  const isPage = find === "pages";
  const lacks = !isPage && missing({ plugin, panel: view }, place, session);
  if (lacks) return <PanelNote title={t(`panels.needs.${lacks}`)} />;
  // 使用时才启动的插件由打开面板启动，不用等它先运行。
  if (!manifest.activation) {
    if (status === "starting") return <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
    if (status === "failed") {
      const retry = () => setPluginEnabled(hostId, manifest.id, true).catch((error) => toastError(t("plugin.enableFailed"), errorText(error)));
      return (
        <PanelNote title={t("panels.failed", { name })} detail={[plugin.error, !canToggle && t("panels.failedRemote", { host: host.name })].filter(Boolean).join("\n")}>
          {canToggle && <Button onClick={() => void retry()}>{t("common.retry")}</Button>}
        </PanelNote>
      );
    }
  }
  if (view.kind === "native") {
    return <NativeView isPage={isPage} hostId={hostId} plugin={plugin} view={{ pluginId: tab.pluginId, viewId: tab.viewId, sessionId, projectId }} title={localized(view.title)} />;
  }
  if (ended) {
    return (
      <PanelNote title={t("panels.ended")} detail={ended.reason && t("panels.endedReason", { reason: ended.reason })}>
        <Button onClick={() => { setEnded(undefined); setAttempt(attempt + 1); }}>{t("panels.reopen")}</Button>
      </PanelNote>
    );
  }
  return (
    <WebPanel
      embedded={!isPage} multiHost={multiHost} onReady={multiHost ? () => setPage("ready") : undefined} key={attempt} id={tab.id} hostId={hostId} pluginId={tab.pluginId} viewId={tab.viewId} entry={view.entry!} title={localized(view.title)}
      sessionId={sessionId} projectId={projectId} state={tab.state} hidden={hidden} onUpdate={onUpdate}
      onEnd={(reason, lost) => lost ? setAttempt((now) => now + 1) : setEnded({ reason })}
    />
  );
}
