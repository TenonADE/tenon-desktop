// 一个面板的内容和它的各种状态：断线、插件停用、启动、失败、结束。右侧边栏和整页共用。
import type { PluginPage, PluginPanel } from "@tenonade/protocol";
import type { PanelUpdate } from "@tenonade/protocol/panel";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowClockwiseIcon, CodeIcon } from "@/components/ui/icons.gen";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { localized, useT } from "@/i18n";
import { loadArtifactFile, mountArtifact, unmountArtifact } from "@/lib/artifact-host";
import { cn } from "@/lib/cn";
import { errorText, openPlugins, setPluginEnabled } from "@/state/actions";
import { missing, openArtifactSource, panelContext, placeSession, usePanels, type ArtifactTab, type PanelTab, type Place, type PluginTab } from "@/state/panels";
import { canTogglePlugin, sessionProject, useApp } from "@/state/store";
import { NativeView } from "./native-view";
import { PanelNote } from "./panel-note";
import { WebPanel } from "./web-panel";

function ArtifactFrame({ hostId, sessionId, tab }: { hostId: string; sessionId: string; tab: ArtifactTab }) {
  const t = useT();
  const { entryPath, projectId } = tab;
  const [src, setSrc] = useState<string | null>();
  const dragging = usePanels(state => state.dragging);
  useEffect(() => {
    const { openId, url } = mountArtifact({ hostId, sessionId, projectId, entryPath });
    // 先读入口，失败时显示可操作的提示。iframe 直接命中本次挂载的缓存。
    let closed = false;
    void loadArtifactFile(openId, entryPath).then(file => {
      if (!closed) setSrc(file ? url : null);
    });
    return () => {
      closed = true;
      unmountArtifact(openId);
    };
  }, [hostId, sessionId, projectId, entryPath]);
  if (src === undefined) return <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
  if (src === null) return <PanelNote title={t("panels.artifactFailed")} />;
  return <iframe title={tab.title} src={src} sandbox="allow-scripts" referrerPolicy="no-referrer"
    className={cn("size-full border-0", dragging && "pointer-events-none")} />;
}

function ArtifactPanel({ place, tab }: { place: Place; tab: ArtifactTab }) {
  const t = useT();
  const { hostId, sessionId } = place;
  const host = useApp(state => state.hosts[hostId]);
  const root = useApp(state => tab.projectId ? host?.projects.find(project => project.id === tab.projectId)?.path
    : sessionId && (placeSession(state, place)?.workspace?.path ?? sessionProject(state, sessionId)?.path));
  const [attempt, setAttempt] = useState(0);
  const note = host?.connection.status !== "open" ? t("panels.offline")
    : host.relayTier === "ordinary" ? t("panels.artifactRelay")
    : !host.features.artifactFiles ? t("panels.artifactOld")
    : !sessionId ? t("panels.needs.session") : undefined;
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line-subtle px-3">
        <span className="min-w-0 flex-1 truncate text-ui text-fg" title={root ? `${root}/${tab.entryPath}` : tab.entryPath}>{tab.title}</span>
        <Button variant="ghost" size="icon-sm" title={t("common.refresh")} aria-label={t("common.refresh")}
          disabled={!!note} onClick={() => setAttempt(value => value + 1)}><ArrowClockwiseIcon /></Button>
        <Button variant="ghost" size="sm" disabled={!host?.features.pluginPanels}
          onClick={() => { if (!openArtifactSource(tab)) toastError(t("panels.artifactNoSource")); }}>
          <CodeIcon />{t("panels.artifactSource")}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        {note ? <PanelNote title={note} /> : <ArtifactFrame key={attempt} hostId={hostId} sessionId={sessionId!} tab={tab} />}
      </div>
    </div>
  );
}

interface PanelProps {
  place: Place;
  /** 从清单里找到这个视图。 */
  find: "panels" | "pages";
  hidden?: boolean;
  multiHost?: boolean;
  onUpdate(change: PanelUpdate): void;
}

export function PanelBody({ tab, ...props }: PanelProps & { tab: PanelTab }) {
  return tab.entryPath !== undefined ? <ArtifactPanel tab={tab} place={props.place} /> : <PluginBody tab={tab} {...props} />;
}

function PluginBody({ tab, place, find, hidden, multiHost, onUpdate }: PanelProps & { tab: PluginTab }) {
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
