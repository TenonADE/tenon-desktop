import type { ArtifactItem } from "@tenonade/protocol";
import { useEffect, useRef, useState } from "react";
import { ArtifactPreview } from "@/components/panels/artifact-preview";
import { ArtifactFrame } from "@/components/panels/artifact-panel";
import { ArrowUpRightIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { hourMinute } from "@/lib/ago";
import { previews } from "@/lib/preview-pool";
import { openSnapshot } from "@/state/panels";
import { artifactIcons, WorkbenchComputer } from "../workbench-link";
import { artifactNote, deviceHost } from "@/state/workbench";
import { useApp, useSlice } from "@/state/store";

export function Thumbnail({ hostId, item, compact }: {
  hostId: string; item: Pick<ArtifactItem, "artifactId" | "version" | "entry" | "title">; compact?: boolean;
}) {
  const height = compact ? 206 : 288;
  const width = compact ? 540 : 760;
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const node = box.current!;
    const resize = new ResizeObserver(([entry]) => setScale(entry!.contentRect.width / width));
    const observer = new IntersectionObserver(entries => previews.visible(setActive, entries.at(-1)!.isIntersecting));
    resize.observe(node);
    observer.observe(node);
    return () => {
      resize.disconnect();
      observer.disconnect();
      previews.release(setActive);
    };
  }, [width]);
  return (
    <div inert ref={box} className="pointer-events-none overflow-hidden bg-field" style={{ height, maskImage: "linear-gradient(black 76%, transparent)" }}>
      {active && scale > 0 && <div className="origin-top-left" style={{ width, height: height / scale, transform: "scale(" + scale + ")" }}>
        {compact
          ? <ArtifactPreview hostId={hostId} artifactId={item.artifactId} version={item.version} path={item.entry} width={width} height={Math.ceil(height / scale)} />
          : <ArtifactFrame source="artifact" preview hostId={hostId} artifactId={item.artifactId} artifactVersion={item.version} entryPath={item.entry} title={item.title} />}
      </div>}
    </div>
  );
}

export function ArtifactCard({ item, sessionId }: { item: ArtifactItem & { preview: boolean }; sessionId: string }) {
  const t = useT();
  const chat = useSlice(sessionId, slice => slice.hostId);
  const host = useApp(s => item.deviceId ? deviceHost(s.hosts, item.deviceId) : chat ? s.hosts[chat] : undefined);
  const hostId = host?.id;
  const note = artifactNote(host, item.artifactId);
  const Icon = artifactIcons[item.kind];
  const summary = host?.artifacts?.find(a => a.id === item.artifactId && a.latestVersion === item.version)?.summary;
  const at = item.endedAt ?? item.startedAt;
  return (
    <div className="relative overflow-hidden rounded-lg border border-line-subtle bg-card shadow-card">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <Icon className="size-icon-toolbar shrink-0 text-fg-muted" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui font-medium text-fg">{item.title}</p>
          <p className="text-meta text-fg-muted">
            {t(`artifacts.${item.kind}`)} · {t(`artifacts.${item.action}`)} · v{item.version}
            <WorkbenchComputer separate chat={chat} hostId={hostId} deviceId={item.deviceId} />
            {at !== undefined && <> · <time>{hourMinute(at)}</time></>}
          </p>
          {note && <p className="text-meta text-fg-muted">{note}</p>}
        </div>
        {!note && <ArrowUpRightIcon className="size-icon shrink-0 text-fg-muted" />}
      </div>
      {hostId && !note && item.preview && item.kind === "note" && summary && <p className="mb-3 line-clamp-3 px-3 text-ui wrap-anywhere text-fg-muted">{summary}</p>}
      {hostId && !note && item.preview && item.kind === "html" && <Thumbnail key={item.id} hostId={hostId} item={item} />}
      {hostId && !note && <button type="button" className="absolute inset-0 rounded-lg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
        aria-label={item.title + " v" + item.version} onClick={() => openSnapshot(hostId, item.artifactId, item.title, item.version, item.kind)} />}
    </div>
  );
}
