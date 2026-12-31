import { ImageBrokenIcon } from "@/components/ui/icons.gen";
import { useContext, useEffect, useRef, useState } from "react";
import { openImage } from "@/components/lightbox";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { RequestError } from "@/lib/client";
import { cn } from "@/lib/cn";
import { loadWebImage, readOriginal, readThumbnail, type ImageTarget } from "@/state/session-images";
import { useSlice } from "@/state/store";
import { FileLink } from "./file-link";
import { ThreadContext } from "./scope";

function imageError(reason: unknown) {
  if (reason instanceof RequestError && reason.error.type === "CommandError") {
    if (reason.error.code === "ImageChanged") return "attach.imageChanged";
    if (reason.error.code === "PermissionDenied") return "attach.imageDenied";
  }
  return "attach.readFailed";
}

type Preview = { blob: Blob; url: string; ready?: boolean; version?: string };

export function ImagePreview({ name, path, replyId, itemId, contentIndex, remote, filePath, owner }: ImageTarget & {
  name: string; owner?: string; remote?: string; filePath?: string;
}) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const chatHost = useSlice(sessionId, slice => slice.hostId);
  const hostId = owner ?? chatHost;
  const button = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState<ReturnType<typeof imageError>>();
  const [opening, setOpening] = useState(false);
  const external = remote && URL.parse(remote);

  useEffect(() => {
    if (!hostId || error) return;
    let current = true;
    let url: string | undefined;
    const load = async () => {
      try {
        const data = remote ? await loadWebImage(remote) : await readThumbnail(hostId, sessionId, { path, replyId, itemId, contentIndex });
        if (!current) return;
        url = URL.createObjectURL(data.blob);
        setPreview({ ...data, url });
      } catch (reason) {
        if (current) setError(imageError(reason));
      }
    };
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(button.current!);
    return () => {
      current = false;
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [hostId, sessionId, path, replyId, itemId, contentIndex, remote, error]);

  const show = async () => {
    if (!hostId) return;
    if (error) {
      setPreview(undefined);
      setError(undefined);
      return;
    }
    if (!preview) return;
    setOpening(true);
    try {
      const blob = preview.version ? await readOriginal(hostId, sessionId, { path, replyId, itemId, contentIndex }, preview.version) : preview.blob;
      if (!button.current) return;
      const filename = path?.split("/").at(-1) ?? (external ? external.pathname.split("/").at(-1) : undefined) ?? name;
      openImage(hostId, [{ id: crypto.randomUUID(), name: filename || name, size: blob.size, mimeType: blob.type, source: blob }], 0);
    } catch (reason) {
      setError(imageError(reason));
    } finally { setOpening(false); }
  };

  const denied = error === "attach.imageDenied";
  const caption = error ? t(error) + (denied ? "" : " · " + t("common.retry")) : undefined;
  return (
    <span className={cn("w-48 max-w-full flex-col items-start gap-1 text-meta text-fg-muted",
      itemId ? "my-1 mr-2 inline-flex align-top" : "tn-reply-image my-2 flex")}>
      <button type="button" ref={button} aria-label={caption ?? t("attach.view", { name })}
        title={caption ?? name} onClick={() => void show()} disabled={denied || opening || (!caption && !preview?.ready)}
        className={cn("relative flex max-w-full items-center justify-center overflow-hidden rounded-lg border border-line-subtle text-fg-muted outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-focus enabled:cursor-zoom-in",
          (!preview || error) && "h-32 w-48 bg-sunken")}>
        {caption ? <span className="flex flex-col items-center gap-1.5 px-2 text-meta break-all">
          <ImageBrokenIcon className="size-icon-nav" />{caption}
        </span> : preview ? <img src={preview.url} draggable={false} alt={name}
          onLoad={() => setPreview({ ...preview, ready: true })}
          onError={() => setError("attach.readFailed")} className="max-h-32 max-w-full" /> : <Spinner />}
        {opening && <span className="absolute inset-0 grid place-items-center bg-overlay"><Spinner /></span>}
      </button>
      <span className="max-w-full truncate" title={remote ?? path ?? name}>
        {filePath ? <FileLink target={{ type: "file", path: filePath }}>{name}</FileLink> :
          external ? <a href={external.href} target="_blank" rel="noreferrer">{name}</a> : name}
      </span>
    </span>
  );
}
