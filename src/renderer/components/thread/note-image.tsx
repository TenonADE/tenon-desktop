import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { readChunks, validArtifactPath } from "@/lib/artifact-host";
import { useApp } from "@/state/store";
import { todosOnline } from "@/state/workbench";

export const webLink = (value: string) => /^https?:\/\/[^\s/]+[^\s]*$/i.test(value) && URL.canParse(value);

export function noteImagePath(src: string) {
  let path: string;
  try {
    path = decodeURIComponent(src);
  } catch {
    return;
  }
  if (path.startsWith("./")) path = path.slice(2);
  if (validArtifactPath(path) && !/:|\p{Cc}/u.test(path)) return path;
}

type Props = { hostId: string; path: string; alt?: string; className: string } &
  ({ noteId: string; draftId?: never } | { draftId: string; noteId?: never });

export function NoteImage({ hostId, path, noteId, draftId, alt, className }: Props) {
  const t = useT();
  const target = useRef<HTMLSpanElement>(null);
  const online = useApp(s => todosOnline(s.hosts[hostId]) && s.hosts[hostId]?.features.artifactFiles);
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const file = noteImagePath(path);
  useEffect(() => {
    if (!file || !online || !target.current || url) return;
    const controller = new AbortController();
    const { signal } = controller;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void readChunks(hostId, { type: "ReadArtifactFile", source: "note", path: file, noteId, draftId }, signal)
        .then(({ body, mimeType }) => {
          if (!signal.aborted && mimeType.startsWith("image/")) setUrl(URL.createObjectURL(new Blob([body], { type: mimeType })));
          else if (!signal.aborted) setFailed(true);
        }, () => { if (!signal.aborted) setFailed(true); });
    });
    observer.observe(target.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [file, hostId, noteId, draftId, online, url]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!file) return <span>{alt}</span>;
  if (url) return <img className={className} src={url} alt={alt ?? ""} />;
  return <span ref={target} className={className + " min-h-6 bg-field text-meta text-fg-muted"}>
    {failed ? t("notes.imageFailed") : alt}
  </span>;
}
