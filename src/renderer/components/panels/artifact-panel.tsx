import type { ArtifactDetail } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowClockwiseIcon, ArrowSquareOutIcon, ChatsIcon } from "@/components/ui/icons.gen";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { mountArtifact, readArtifactEntry, unmountArtifact, type Artifact } from "@/lib/artifact-host";
import { RequestError } from "@/lib/client";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { errorText, openSession } from "@/state/actions";
import { artifactNote } from "@/state/artifacts";
import { clientFor } from "@/state/connections";
import { openSnapshot, usePanels } from "@/state/panels";
import { useApp } from "@/state/store";
import { PanelNote } from "./panel-note";

/** 实时文件、缩略图和交互视图各有独立的打开 ID。 */
export function ArtifactFrame(props: Artifact & { title: string; preview?: boolean }) {
  const t = useT();
  const { hostId, entryPath, title, preview } = props;
  const { artifactId, artifactVersion } = props.source === "artifact" ? props : {};
  const { sessionId, projectId } = props.source === "file" ? props : {};
  const [src, setSrc] = useState<string>();
  const [failure, setFailure] = useState<"artifacts.forbidden" | "artifacts.failed" | "panels.artifactFailed">();
  const dragging = usePanels(state => state.dragging);
  useEffect(() => {
    const { openId, url } = mountArtifact(artifactId !== undefined
      ? { hostId, source: "artifact", artifactId, artifactVersion: artifactVersion!, entryPath }
      : { hostId, source: "file", sessionId: sessionId!, projectId, entryPath });
    let closed = false;
    const failed = artifactId ? "artifacts.failed" : "panels.artifactFailed";
    void readArtifactEntry(openId, entryPath).then(file => {
      if (!closed) {
        if (file) setSrc(url);
        else setFailure(failed);
      }
    }, error => {
      if (closed) return;
      const denied = error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "Forbidden";
      setFailure(artifactId && denied ? "artifacts.forbidden" : failed);
    });
    return () => {
      closed = true;
      unmountArtifact(openId);
    };
  }, [hostId, artifactId, artifactVersion, sessionId, projectId, entryPath]);
  if (failure) return <PanelNote title={t(failure)} />;
  if (!src) return <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
  return <iframe title={title} src={src} inert={preview} tabIndex={preview ? -1 : undefined} sandbox="allow-scripts" referrerPolicy="no-referrer"
    className={cn("size-full border-0", (preview || dragging) && "pointer-events-none")} />;
}

export function ArtifactPanel({ hostId, artifactId, title, version, globalPage }: {
  hostId: string; artifactId: string; title: string; version?: number; globalPage?: boolean;
}) {
  const t = useT();
  const note = useApp(state => artifactNote(state.hosts[hostId], artifactId));
  const latest = useApp(state => state.hosts[hostId]?.artifacts?.find(a => a.id === artifactId)?.latestVersion);
  const [detail, setDetail] = useState<ArtifactDetail>();
  const [error, setError] = useState<string>();
  function choose(choice?: number) {
    if (globalPage) useApp.setState({ artifactSelection: { hostId, artifactId, version: choice } });
    else openSnapshot(hostId, artifactId, title, choice);
  }
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (note) return;
    const controller = new AbortController();
    const { signal } = controller;
    void clientFor(hostId).request({ type: "GetArtifact", artifactId }, undefined, signal).then(({ artifact }) => {
      if (!signal.aborted) {
        setDetail(artifact);
        setError(undefined);
      }
    }, failure => {
      if (!signal.aborted) setError(errorText(failure));
    });
    return () => controller.abort();
  // 新版本通知与手动刷新都需要重新获取完整版本列表。
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [hostId, artifactId, latest, attempt, note]);

  const current = detail?.versions.find(v => v.version === (version ?? detail.latestVersion));
  const source = detail?.sourceSessionId;
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-10 shrink-0 items-center gap-1 border-b border-line-subtle px-3">
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{detail?.title ?? title}</span>
        {detail && <Select label={t("artifacts.version")} value={String(current?.version)}
          className="h-7 px-2 text-meta" options={detail.versions.toSorted((a, b) => b.version - a.version).map(v => ({
            value: String(v.version), label: "v" + v.version,
          }))} onChange={value => choose(Number(value) === detail.latestVersion ? undefined : Number(value))} />}
        <Button variant="ghost" size="icon-sm" title={t("common.refresh")} aria-label={t("common.refresh")}
          disabled={!!note} onClick={() => setAttempt(n => n + 1)}><ArrowClockwiseIcon /></Button>
        {globalPage ? source && <Button variant="ghost" size="sm" onClick={() => openSession(source, hostId)}>
          <ChatsIcon />{t("artifacts.source")}
        </Button> : <Button variant="ghost" size="icon-sm" title={t("artifacts.open")} aria-label={t("artifacts.open")}
          onClick={() => useApp.setState({ page: "workbench", artifactSelection: { hostId, artifactId, version } })}>
          <ArrowSquareOutIcon />
        </Button>}
      </div>
      <div className="min-h-0 flex-1">
        {note || error ? <PanelNote title={note ?? t("artifacts.failed")} detail={note ? undefined : error} />
          : current ? <ArtifactFrame source="artifact" key={current.version + "/" + attempt} hostId={hostId} artifactId={artifactId}
              artifactVersion={current.version} entryPath={current.entry} title={detail?.title ?? title} />
          : <PanelNote title={t(detail ? "artifacts.failed" : "panels.starting")} />}
      </div>
    </div>
  );
}
